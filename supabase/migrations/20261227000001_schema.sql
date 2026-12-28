-- Tables and the rules that must hold no matter which code writes to them.

create schema if not exists private;
revoke all on schema private from public;

-- Same pattern as EMAIL_OK in lead-mailer/mailer.py. Also blocks header injection.
create function private.is_email(p_email text) returns boolean
language sql immutable set search_path = ''
as $$
  select p_email = lower(p_email)
     and length(p_email) <= 254
     and p_email ~ '^[^@\s,;<>]+@[^@\s,;<>]+\.[^@\s,;<>]+$'
$$;

create table public.mailboxes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  -- Unique across all users: two logins sharing a mailbox would double its daily cap.
  email text not null unique check (private.is_email(email)),
  from_name text not null check (btrim(from_name) <> '' and from_name !~ '[\r\n]'),
  postal_address text not null check (btrim(postal_address) <> ''),
  timezone text not null,
  daily_cap integer not null default 10 check (daily_cap between 1 and 100),
  next_send_at timestamptz,
  paused boolean not null default false,
  consecutive_failures integer not null default 0,
  last_error text,
  created_at timestamptz not null default now(),
  unique (id, user_id)
);
create index on public.mailboxes (user_id);

-- Kept apart from mailboxes so no browser role can read even the ciphertext.
-- No row means the mailbox is disconnected.
create table public.mailbox_secrets (
  mailbox_id uuid primary key references public.mailboxes (id) on delete cascade,
  encrypted_password text not null,
  updated_at timestamptz not null default now()
);

create table public.campaigns (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  mailbox_id uuid not null,
  name text not null check (btrim(name) <> ''),
  subject text not null default '' check (subject !~ '[\r\n]'),
  body text not null default '',
  start_date date not null,
  -- ISO weekdays: 1 = Monday, 7 = Sunday
  sending_days smallint[] not null default '{1,2,3,4,5}'
    check (cardinality(sending_days) > 0
           and sending_days <@ '{1,2,3,4,5,6,7}'::smallint[]
           and array_position(sending_days, null) is null),
  start_time time not null default '09:00',
  end_time time not null default '17:00',
  status text not null default 'draft' check (status in ('draft', 'active', 'paused', 'done')),
  started_at timestamptz,
  created_at timestamptz not null default now(),
  check (start_time < end_time),
  unique (id, user_id),
  -- The pair stops a campaign using someone else's mailbox.
  foreign key (mailbox_id, user_id) references public.mailboxes (id, user_id)
);
create index on public.campaigns (user_id);
create index on public.campaigns (mailbox_id, status, started_at);

create table public.leads (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  campaign_id uuid not null,
  email text not null check (private.is_email(email)),
  fields jsonb not null default '{}' check (jsonb_typeof(fields) = 'object'),
  status text not null default 'pending'
    check (status in ('pending', 'sending', 'sent', 'failed', 'unknown', 'skipped')),
  position bigint generated always as identity,
  claim_id uuid unique,
  claimed_at timestamptz,
  sent_at timestamptz,
  message_id text,
  error text,
  created_at timestamptz not null default now(),
  -- One campaign per address, for each user.
  unique (user_id, email),
  foreign key (campaign_id, user_id) references public.campaigns (id, user_id) on delete cascade
);
create index on public.leads (campaign_id, status, position);

create table public.suppressions (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  email text not null check (private.is_email(email)),
  reason text not null default 'manual',
  created_at timestamptz not null default now(),
  primary key (user_id, email)
);

-- One permanent row per attempted address, replacing sent_log.csv.
-- It outlives the campaign and the lead. The primary key is what makes a second
-- email to the same address impossible.
create table public.send_history (
  user_id uuid not null references auth.users (id) on delete cascade,
  email text not null check (private.is_email(email)),
  mailbox_id uuid not null,
  claim_id uuid not null unique,
  attempted_at timestamptz not null,
  outcome text not null default 'sending' check (outcome in ('sending', 'sent', 'failed', 'unknown')),
  -- Lives here so unsubscribe links keep working after a campaign is deleted.
  unsubscribe_token uuid not null unique default gen_random_uuid(),
  primary key (user_id, email),
  foreign key (mailbox_id, user_id) references public.mailboxes (id, user_id)
);
create index on public.send_history (mailbox_id, attempted_at);
create index on public.send_history (mailbox_id) where outcome = 'sending';

-- Triggers ------------------------------------------------------------------

create function private.normalise_email_column() returns trigger
language plpgsql set search_path = ''
as $$
begin
  new.email := lower(regexp_replace(new.email, '^\s+|\s+$', '', 'g'));
  return new;
end $$;

create trigger a_normalise before insert or update of email on public.mailboxes
  for each row execute function private.normalise_email_column();
create trigger a_normalise before insert or update of email on public.leads
  for each row execute function private.normalise_email_column();
create trigger a_normalise before insert or update of email on public.suppressions
  for each row execute function private.normalise_email_column();
create trigger a_normalise before insert or update of email on public.send_history
  for each row execute function private.normalise_email_column();

create function private.check_mailbox() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if not exists (select 1 from pg_catalog.pg_timezone_names where name = new.timezone) then
    raise exception 'Unknown timezone: %', new.timezone using errcode = 'check_violation';
  end if;
  -- Resuming by hand starts the failure count again.
  if tg_op = 'UPDATE' and old.paused and not new.paused then
    new.consecutive_failures := 0;
    new.last_error := null;
  end if;
  return new;
end $$;

create trigger b_check before insert or update of timezone, paused on public.mailboxes
  for each row execute function private.check_mailbox();

create function private.check_new_lead() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if exists (select 1 from public.send_history h where h.user_id = new.user_id and h.email = new.email) then
    raise exception 'Already contacted: %', new.email using errcode = 'unique_violation';
  end if;
  if exists (select 1 from public.suppressions s where s.user_id = new.user_id and s.email = new.email) then
    raise exception 'On the suppression list: %', new.email using errcode = 'check_violation';
  end if;
  -- Starting a campaign confirms an exact lead count, so leads can't be added afterwards.
  if exists (select 1 from public.campaigns c
             where c.id = new.campaign_id and c.user_id = new.user_id and c.status <> 'draft') then
    raise exception 'Leads can only be added to a draft campaign' using errcode = 'check_violation';
  end if;
  return new;
end $$;

create trigger b_check before insert on public.leads
  for each row execute function private.check_new_lead();

create function private.skip_suppressed_lead() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  update public.leads
     set status = 'skipped', error = 'Suppressed: ' || new.reason
   where user_id = new.user_id and email = new.email and status = 'pending';
  return null;
end $$;

create trigger skip_lead after insert on public.suppressions
  for each row execute function private.skip_suppressed_lead();

create function private.check_campaign() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.status <> old.status then
    if not ((old.status = 'draft' and new.status = 'active')
         or (old.status = 'active' and new.status in ('paused', 'done'))
         or (old.status = 'paused' and new.status in ('active', 'done'))) then
      raise exception 'A % campaign cannot become %', old.status, new.status using errcode = 'check_violation';
    end if;
    if old.status = 'draft' then
      if btrim(new.subject) = '' or btrim(new.body) = '' then
        raise exception 'Write a subject and body before starting' using errcode = 'check_violation';
      end if;
      if not exists (select 1 from public.leads l where l.campaign_id = new.id and l.status = 'pending') then
        raise exception 'Add at least one lead before starting' using errcode = 'check_violation';
      end if;
      new.started_at := clock_timestamp();
    end if;
  end if;
  if old.status <> 'draft' and new.mailbox_id <> old.mailbox_id then
    raise exception 'The mailbox cannot change after a campaign starts' using errcode = 'check_violation';
  end if;
  if old.status in ('active', 'done')
     and (new.subject, new.body, new.start_date, new.sending_days, new.start_time, new.end_time)
         is distinct from
         (old.subject, old.body, old.start_date, old.sending_days, old.start_time, old.end_time) then
    raise exception 'Pause the campaign before editing it' using errcode = 'check_violation';
  end if;
  return new;
end $$;

create trigger b_check before update on public.campaigns
  for each row execute function private.check_campaign();
