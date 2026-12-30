-- One campaign can send from several mailboxes. Each lead belongs to exactly one of them,
-- so every rule that locks, caps or spaces a mailbox works as before.
--
-- campaigns.mailbox_id stays as the first of the campaign's mailboxes.

alter table public.leads add column mailbox_id uuid;
update public.leads l set mailbox_id = c.mailbox_id from public.campaigns c where c.id = l.campaign_id;
alter table public.leads
  alter column mailbox_id set not null,
  -- The pair stops a lead being sent from someone else's mailbox.
  add foreign key (mailbox_id, user_id) references public.mailboxes (id, user_id);
create index on public.leads (mailbox_id, status);
grant insert (mailbox_id) on public.leads to authenticated;

-- A lead saved without a mailbox uses the campaign's. Reads any campaign, because the
-- foreign keys then reject one that isn't the caller's.
create function private.default_lead_mailbox() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.mailbox_id is null then
    select c.mailbox_id into new.mailbox_id from public.campaigns c where c.id = new.campaign_id;
  end if;
  return new;
end $$;
create trigger a_mailbox before insert on public.leads
  for each row execute function private.default_lead_mailbox();

-- A campaign's own daily limit now applies to each of its mailboxes separately.
create or replace function private.campaign_allowance(p_campaign uuid, p_mailbox uuid, p_limit integer, p_timezone text, p_now timestamptz)
returns bigint
language sql stable set search_path = ''
as $$
  select case when p_limit is not null then
    greatest(0, p_limit - (
      select count(*) from public.send_history h
       where h.campaign_id = p_campaign and h.mailbox_id = p_mailbox
         and h.attempted_at >= date_trunc('day', p_now at time zone p_timezone) at time zone p_timezone))
  end
$$;

-- Campaigns with leads this mailbox may send at p_now.
create or replace function private.open_campaigns(p_mailbox uuid, p_now timestamptz)
returns table (campaign_id uuid, started_at timestamptz, closes_at timestamptz, pending bigint)
language sql stable set search_path = ''
as $$
  select c.id, c.started_at, (t.local::date + c.end_time) at time zone m.timezone, a.n
    from public.mailboxes m
    cross join lateral (select p_now at time zone m.timezone as local) t
    cross join public.campaigns c
    cross join lateral (
      select count(*) as n from public.leads l
       where l.campaign_id = c.id and l.mailbox_id = m.id and l.status = 'pending'
         and not exists (select 1 from public.suppressions s
                          where s.user_id = l.user_id and s.email = l.email)
    ) p
    -- least() ignores a null allowance
    cross join lateral (
      select least(p.n, private.campaign_allowance(c.id, m.id, c.daily_limit, m.timezone, p_now)) as n
    ) a
   where m.id = p_mailbox
     and c.user_id = m.user_id
     and c.status = 'active'
     and c.start_date <= t.local::date
     and extract(isodow from t.local)::smallint = any (c.sending_days)
     and t.local::time >= c.start_time
     and t.local::time < c.end_time
     and a.n > 0
$$;

create or replace function private.plan_next_send(p_mailbox uuid, p_now timestamptz) returns timestamptz
language plpgsql volatile set search_path = ''
as $$
declare
  v_mailbox public.mailboxes;
  v_used bigint := private.attempts_today(p_mailbox, p_now);
  v_left bigint;
  v_last timestamptz;
  v_closes timestamptz;
  v_pending bigint;
  v_next timestamptz;
  v_window interval;
  v_local timestamp;
begin
  select * into v_mailbox from public.mailboxes where id = p_mailbox;
  select max(attempted_at) into v_last from public.send_history where mailbox_id = p_mailbox;
  v_left := v_mailbox.daily_cap - v_used;
  v_local := p_now at time zone v_mailbox.timezone;

  if v_left > 0 then
    select (array_agg(o.closes_at order by o.started_at, o.campaign_id))[1], sum(o.pending)
      into v_closes, v_pending
      from private.open_campaigns(p_mailbox, p_now) o;
  end if;

  if v_closes is not null then
    if v_used = 0 then
      v_next := p_now;
    else
      -- "+ 1" leaves room after the last email, so the longest gap still fits the window.
      v_next := p_now + (v_closes - p_now) / (least(v_left, v_pending) + 1) * (0.7 + random() * 0.6);
    end if;
  else
    -- Nothing more can go now: find the next window that opens.
    select (d.day + c.start_time) at time zone v_mailbox.timezone, c.end_time - c.start_time
      into v_next, v_window
      from public.campaigns c
      cross join lateral (
        select private.campaign_allowance(c.id, p_mailbox, c.daily_limit, v_mailbox.timezone, p_now) as n
      ) a
      cross join lateral (
        select greatest(c.start_date, v_local::date) + i as day from generate_series(0, 7) i
      ) d
     where c.user_id = v_mailbox.user_id
       and c.status = 'active'
       and extract(isodow from d.day)::smallint = any (c.sending_days)
       and d.day + c.start_time > v_local
       and ((v_left > 0 and a.n is distinct from 0) or d.day > v_local::date)
       and exists (select 1 from public.leads l where l.campaign_id = c.id and l.mailbox_id = p_mailbox
                      and l.status = 'pending')
     order by 1
     limit 1;
    -- Don't start on the same minute every day.
    v_next := v_next + random() * least(v_window / 4, interval '30 minutes');
  end if;

  return greatest(v_next, case when v_next is not null then v_last + interval '2 minutes' end);
end $$;

drop function private.campaign_allowance(uuid, integer, text, timestamptz);

-- Close campaigns that have nothing left to send from any mailbox. If two mailboxes send
-- the last two leads at the same moment, neither sees the other's; the next run closes it.
create or replace function private.finish_campaigns(p_mailbox uuid) returns void
language sql volatile set search_path = ''
as $$
  update public.campaigns set status = 'done'
   where id in (
     select c.id from public.campaigns c
      where (c.mailbox_id = p_mailbox
             or exists (select 1 from public.leads l where l.campaign_id = c.id and l.mailbox_id = p_mailbox))
        and c.status in ('active', 'paused')
        and not exists (select 1 from public.leads l
                         where l.campaign_id = c.id and l.status in ('pending', 'sending'))
      for update skip locked)
$$;

create or replace function public.claim_due_leads(p_now timestamptz default now(), p_limit integer default 20)
returns table (
  claim_id uuid, lead_id uuid, campaign_id uuid, mailbox_id uuid, user_id uuid,
  mailbox_email text, from_name text, postal_address text,
  subject text, body text, lead_email text, fields jsonb, unsubscribe_token uuid
)
language plpgsql volatile security invoker set search_path = ''
as $$
#variable_conflict use_column
declare
  v_mailbox record;
  v_stuck record;
  v_lead record;
  v_claim uuid;
  v_token uuid;
  v_claimed integer := 0;
begin
  -- A send that never reported back may have gone out, so it is never retried.
  for v_stuck in
    select h.claim_id from public.send_history h
      join public.mailboxes m on m.id = h.mailbox_id
     where h.outcome = 'sending' and h.attempted_at < p_now - interval '10 minutes'
     for update of m skip locked
  loop
    perform public.record_send_result(v_stuck.claim_id, 'unknown', null,
      'No result after 10 minutes. It may have been sent, so check by hand.', p_now);
  end loop;

  for v_mailbox in
    select m.* from public.mailboxes m
     where not m.paused
       and (m.next_send_at is null or m.next_send_at <= p_now)
       and exists (select 1 from public.mailbox_secrets s where s.mailbox_id = m.id)
       and exists (select 1 from public.campaigns c where c.status = 'active' and c.user_id = m.user_id
                      and (c.mailbox_id = m.id
                           or exists (select 1 from public.leads l where l.campaign_id = c.id and l.mailbox_id = m.id)))
     order by m.next_send_at nulls first, m.id
     for update of m skip locked
  loop
    exit when v_claimed >= p_limit;

    -- These run after the lock, so they see everything earlier runs committed.
    continue when exists (select 1 from public.send_history h
                           where h.mailbox_id = v_mailbox.id and h.outcome = 'sending');
    perform private.finish_campaigns(v_mailbox.id);
    if private.attempts_today(v_mailbox.id, p_now) >= v_mailbox.daily_cap then
      update public.mailboxes set next_send_at = private.plan_next_send(id, p_now) where id = v_mailbox.id;
      continue;
    end if;

    loop
      select l.id, l.user_id, l.email, l.fields, c.id as campaign_id, c.subject, c.body
        into v_lead
        from private.open_campaigns(v_mailbox.id, p_now) o
        join public.campaigns c on c.id = o.campaign_id
        join public.leads l on l.campaign_id = c.id and l.mailbox_id = v_mailbox.id
       where l.status = 'pending'
         and not exists (select 1 from public.suppressions s
                          where s.user_id = l.user_id and s.email = l.email)
       order by c.started_at, c.id, l.position
       limit 1
       for update of l skip locked;
      exit when not found;

      v_claim := gen_random_uuid();
      v_token := null;
      insert into public.send_history (user_id, email, mailbox_id, claim_id, attempted_at)
      values (v_lead.user_id, v_lead.email, v_mailbox.id, v_claim, p_now)
      on conflict do nothing
      returning send_history.unsubscribe_token into v_token;

      if v_token is null then
        update public.leads set status = 'skipped', error = 'Already contacted' where id = v_lead.id;
        continue;
      end if;

      update public.leads
         set status = 'sending', claim_id = v_claim, claimed_at = p_now, error = null
       where id = v_lead.id;
      update public.mailboxes set next_send_at = private.plan_next_send(id, p_now) where id = v_mailbox.id;

      v_claimed := v_claimed + 1;
      return query select v_claim, v_lead.id, v_lead.campaign_id, v_mailbox.id, v_lead.user_id,
        v_mailbox.email, v_mailbox.from_name, v_mailbox.postal_address,
        v_lead.subject, v_lead.body, v_lead.email, v_lead.fields, v_token;
      exit;
    end loop;
  end loop;
end $$;

-- Re-plan every mailbox a campaign uses, always locking them in the same order.
create or replace function private.replan_mailbox() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_mailboxes uuid[];
begin
  if tg_table_name = 'mailboxes' then
    v_mailboxes := array[new.id];
  else
    select array_agg(distinct l.mailbox_id) into v_mailboxes
      from public.leads l where l.campaign_id = new.id and l.status = 'pending';
  end if;
  perform 1 from public.mailboxes where id = any (v_mailboxes) order by id for update;
  update public.mailboxes set next_send_at = private.plan_next_send(id, now()) where id = any (v_mailboxes);
  return null;
end $$;

-- Leads may now name their mailbox.
create or replace function public.save_draft(p_campaign jsonb, p_leads jsonb, p_id uuid default null)
returns uuid
language plpgsql volatile security invoker set search_path = ''
as $$
declare
  v public.campaigns := jsonb_populate_record(null::public.campaigns, p_campaign);
  v_id uuid := p_id;
begin
  if jsonb_array_length(p_leads) not between 1 and 2000 then
    raise exception 'A campaign needs 1 to 2000 leads' using errcode = 'check_violation';
  end if;

  if v_id is null then
    insert into public.campaigns (mailbox_id, name, subject, body, start_date, sending_days, start_time,
                                  end_time, personal_line, skip_shared_inboxes, one_per_company, daily_limit)
    values (v.mailbox_id, v.name, v.subject, v.body, v.start_date, v.sending_days, v.start_time,
            v.end_time, v.personal_line, v.skip_shared_inboxes, v.one_per_company, v.daily_limit)
    returning id into v_id;
  else
    update public.campaigns
       set (mailbox_id, name, subject, body, start_date, sending_days, start_time,
            end_time, personal_line, skip_shared_inboxes, one_per_company, daily_limit)
         = (v.mailbox_id, v.name, v.subject, v.body, v.start_date, v.sending_days, v.start_time,
            v.end_time, v.personal_line, v.skip_shared_inboxes, v.one_per_company, v.daily_limit)
     where id = v_id and status = 'draft';
    if not found then
      raise exception 'Only a draft can be edited' using errcode = 'check_violation';
    end if;
    delete from public.leads where campaign_id = v_id;
  end if;

  insert into public.leads (campaign_id, mailbox_id, email, fields)
  select v_id, coalesce((x.lead ->> 'mailbox_id')::uuid, v.mailbox_id), x.lead ->> 'email', x.lead -> 'fields'
    from jsonb_array_elements(p_leads) with ordinality as x (lead, n)
   order by x.n;
  return v_id;
end $$;

revoke all on all functions in schema private from public;
grant execute on all functions in schema private to service_role;
