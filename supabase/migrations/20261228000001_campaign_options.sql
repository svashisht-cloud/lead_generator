-- Per-campaign options, and saving a campaign together with its leads.

alter table public.campaigns
  add column personal_line boolean not null default true,
  add column skip_shared_inboxes boolean not null default false,
  add column one_per_company boolean not null default true,
  -- Lower than the mailbox's cap, so other campaigns can use the rest. Null means no extra limit.
  add column daily_limit integer check (daily_limit between 1 and 100);

grant insert (personal_line, skip_shared_inboxes, one_per_company, daily_limit) on public.campaigns to authenticated;
grant update (personal_line, skip_shared_inboxes, one_per_company, daily_limit) on public.campaigns to authenticated;

-- No foreign key: history outlives the campaign.
alter table public.send_history add column campaign_id uuid;
create index on public.send_history (campaign_id, attempted_at);
grant select (campaign_id) on public.send_history to authenticated;

-- What a campaign may still send today under its own limit. Null means no limit.
create function private.campaign_allowance(p_campaign uuid, p_limit integer, p_timezone text, p_now timestamptz)
returns bigint
language sql stable set search_path = ''
as $$
  select case when p_limit is not null then
    greatest(0, p_limit - (
      select count(*) from public.send_history h
       where h.campaign_id = p_campaign
         and h.attempted_at >= date_trunc('day', p_now at time zone p_timezone) at time zone p_timezone))
  end
$$;

-- As before, but "pending" is what may still go today, so a campaign at its limit drops out.
create or replace function private.open_campaigns(p_mailbox uuid, p_now timestamptz)
returns table (campaign_id uuid, started_at timestamptz, closes_at timestamptz, pending bigint)
language sql stable set search_path = ''
as $$
  select c.id, c.started_at, (t.local::date + c.end_time) at time zone m.timezone, a.n
    from public.mailboxes m
    cross join lateral (select p_now at time zone m.timezone as local) t
    join public.campaigns c on c.mailbox_id = m.id
    cross join lateral (
      select count(*) as n from public.leads l
       where l.campaign_id = c.id and l.status = 'pending'
         and not exists (select 1 from public.suppressions s
                          where s.user_id = l.user_id and s.email = l.email)
    ) p
    -- least() ignores a null allowance
    cross join lateral (
      select least(p.n, private.campaign_allowance(c.id, c.daily_limit, m.timezone, p_now)) as n
    ) a
   where m.id = p_mailbox
     and c.status = 'active'
     and c.start_date <= t.local::date
     and extract(isodow from t.local)::smallint = any (c.sending_days)
     and t.local::time >= c.start_time
     and t.local::time < c.end_time
     and a.n > 0
$$;

-- Tag each attempt with its campaign. A trigger keeps claim_due_leads unchanged.
create function private.tag_history() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if new.campaign_id is null then
    select l.campaign_id into new.campaign_id from public.leads l
     where l.user_id = new.user_id and l.email = new.email;
  end if;
  return new;
end $$;
create trigger b_tag before insert on public.send_history
  for each row execute function private.tag_history();

-- Which of these addresses can't be used, and why. Runs as the caller, so it only
-- ever sees their own rows. p_campaign is the draft being edited, if any.
create function public.check_addresses(p_emails text[], p_campaign uuid default null)
returns table (email text, reason text)
language sql stable security invoker set search_path = ''
as $$
  select e.email,
         case when s.email is not null then 'suppressed'
              when h.email is not null then 'contacted'
              else 'in_campaign' end
    from (select distinct unnest(p_emails) as email) e
    left join public.suppressions s on s.user_id = (select auth.uid()) and s.email = e.email
    left join public.send_history h on h.user_id = (select auth.uid()) and h.email = e.email
    left join public.leads l on l.user_id = (select auth.uid()) and l.email = e.email
                            and l.campaign_id is distinct from p_campaign
   where s.email is not null or h.email is not null or l.email is not null
$$;

-- Create a draft, or replace one, together with its leads. All or nothing.
-- Runs as the caller, so grants, row level security and every trigger still apply.
create function public.save_draft(p_campaign jsonb, p_leads jsonb, p_id uuid default null)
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

  insert into public.leads (campaign_id, email, fields)
  select v_id, x.lead ->> 'email', x.lead -> 'fields'
    from jsonb_array_elements(p_leads) with ordinality as x (lead, n)
   order by x.n;
  return v_id;
end $$;

revoke all on function private.campaign_allowance(uuid, integer, text, timestamptz) from public;
revoke all on function private.tag_history() from public;
grant execute on function private.campaign_allowance(uuid, integer, text, timestamptz) to service_role;
revoke all on function public.check_addresses(text[], uuid) from public, anon;
revoke all on function public.save_draft(jsonb, jsonb, uuid) from public, anon;
grant execute on function public.check_addresses(text[], uuid) to authenticated;
grant execute on function public.save_draft(jsonb, jsonb, uuid) to authenticated;

-- Planning the next send must also respect the campaign's own limit.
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
        select private.campaign_allowance(c.id, c.daily_limit, v_mailbox.timezone, p_now) as n
      ) a
      cross join lateral (
        select greatest(c.start_date, v_local::date) + i as day from generate_series(0, 7) i
      ) d
     where c.mailbox_id = p_mailbox
       and c.status = 'active'
       and extract(isodow from d.day)::smallint = any (c.sending_days)
       and d.day + c.start_time > v_local
       and ((v_left > 0 and a.n is distinct from 0) or d.day > v_local::date)
       and exists (select 1 from public.leads l where l.campaign_id = c.id and l.status = 'pending')
     order by 1
     limit 1;
    -- Don't start on the same minute every day.
    v_next := v_next + random() * least(v_window / 4, interval '30 minutes');
  end if;

  return greatest(v_next, case when v_next is not null then v_last + interval '2 minutes' end);
end $$;
