-- Claiming leads, recording results and spacing sends.
--
-- Lock order is always mailbox -> lead. Campaign rows are only ever locked with
-- "skip locked" here, so a user pausing a campaign can't deadlock with a send.

-- Campaigns that may send from this mailbox at p_now, with their pending leads.
create function private.open_campaigns(p_mailbox uuid, p_now timestamptz)
returns table (campaign_id uuid, started_at timestamptz, closes_at timestamptz, pending bigint)
language sql stable set search_path = ''
as $$
  select c.id, c.started_at, (t.local::date + c.end_time) at time zone m.timezone, p.n
    from public.mailboxes m
    cross join lateral (select p_now at time zone m.timezone as local) t
    join public.campaigns c on c.mailbox_id = m.id
    cross join lateral (
      select count(*) as n from public.leads l
       where l.campaign_id = c.id and l.status = 'pending'
         and not exists (select 1 from public.suppressions s
                          where s.user_id = l.user_id and s.email = l.email)
    ) p
   where m.id = p_mailbox
     and c.status = 'active'
     and c.start_date <= t.local::date
     and extract(isodow from t.local)::smallint = any (c.sending_days)
     and t.local::time >= c.start_time
     and t.local::time < c.end_time
     and p.n > 0
$$;

-- Attempts since midnight in the mailbox's own timezone, across all its campaigns.
create function private.attempts_today(p_mailbox uuid, p_now timestamptz) returns bigint
language sql stable set search_path = ''
as $$
  select count(*)
    from public.mailboxes m
    join public.send_history h on h.mailbox_id = m.id
   where m.id = p_mailbox
     and h.attempted_at >= date_trunc('day', p_now at time zone m.timezone) at time zone m.timezone
$$;

-- When this mailbox should send next. Null if nothing is waiting.
create function private.plan_next_send(p_mailbox uuid, p_now timestamptz) returns timestamptz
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
        select greatest(c.start_date, v_local::date) + i as day from generate_series(0, 7) i
      ) d
     where c.mailbox_id = p_mailbox
       and c.status = 'active'
       and extract(isodow from d.day)::smallint = any (c.sending_days)
       and d.day + c.start_time > v_local
       and (v_left > 0 or d.day > v_local::date)
       and exists (select 1 from public.leads l where l.campaign_id = c.id and l.status = 'pending')
     order by 1
     limit 1;
    -- Don't start on the same minute every day.
    v_next := v_next + random() * least(v_window / 4, interval '30 minutes');
  end if;

  return greatest(v_next, case when v_next is not null then v_last + interval '2 minutes' end);
end $$;

-- Close campaigns that have nothing left to send.
create function private.finish_campaigns(p_mailbox uuid) returns void
language sql volatile set search_path = ''
as $$
  update public.campaigns set status = 'done'
   where id in (
     select c.id from public.campaigns c
      where c.mailbox_id = p_mailbox
        and c.status in ('active', 'paused')
        and not exists (select 1 from public.leads l
                         where l.campaign_id = c.id and l.status in ('pending', 'sending'))
      for update skip locked)
$$;

-- Record how an attempt ended. Returns false if the claim is unknown or already settled,
-- so a late or repeated call changes nothing.
--   sent         delivered to the mail server
--   failed       refused by the mail server; final
--   unknown      may or may not have gone out; final, never retried
--   not_sent     could not connect, nothing handed over; lead goes back to pending
--   auth_failed  login refused; lead goes back to pending and the mailbox pauses
--   skipped      the email could not be built (blank field); final, nothing sent
create function public.record_send_result(
  p_claim_id uuid,
  p_outcome text,
  p_message_id text default null,
  p_error text default null,
  p_now timestamptz default now()
) returns boolean
language plpgsql volatile security invoker set search_path = ''
as $$
declare
  v_mailbox uuid;
  v_attempt public.send_history;
  v_nothing_sent boolean := p_outcome in ('not_sent', 'auth_failed', 'skipped');
begin
  if p_outcome is null
     or p_outcome not in ('sent', 'failed', 'unknown', 'not_sent', 'auth_failed', 'skipped') then
    raise exception 'Unknown outcome: %', p_outcome;
  end if;

  select mailbox_id into v_mailbox from public.send_history where claim_id = p_claim_id;
  perform 1 from public.mailboxes where id = v_mailbox for update;
  select * into v_attempt from public.send_history
   where claim_id = p_claim_id and outcome = 'sending' for update;
  if not found then
    return false;
  end if;

  if v_nothing_sent then
    delete from public.send_history where claim_id = p_claim_id;
  else
    update public.send_history set outcome = p_outcome where claim_id = p_claim_id;
  end if;

  if p_outcome in ('not_sent', 'auth_failed') then
    update public.leads l
       set status = case when s.email is null then 'pending' else 'skipped' end,
           error = case when s.email is null then p_error else 'Suppressed: ' || s.reason end,
           claim_id = null, claimed_at = null
      from (select 1) one
      left join public.suppressions s
        on s.user_id = v_attempt.user_id and s.email = v_attempt.email
     where l.claim_id = p_claim_id;
  else
    update public.leads
       set status = p_outcome, error = p_error, message_id = p_message_id,
           sent_at = case when p_outcome = 'sent' then p_now end
     where claim_id = p_claim_id;
  end if;

  if p_outcome = 'sent' then
    update public.mailboxes set consecutive_failures = 0, last_error = null where id = v_mailbox;
  elsif p_outcome <> 'skipped' then
    update public.mailboxes
       set consecutive_failures = consecutive_failures + 1,
           last_error = p_error,
           paused = paused or p_outcome = 'auth_failed' or consecutive_failures + 1 >= 3
     where id = v_mailbox;
  end if;

  if v_nothing_sent then
    update public.mailboxes
       set next_send_at = greatest(private.plan_next_send(id, p_now), p_now + interval '2 minutes')
     where id = v_mailbox;
  end if;

  perform private.finish_campaigns(v_mailbox);
  return true;
end $$;

-- Claim at most one due lead per mailbox and mark it "sending".
create function public.claim_due_leads(p_now timestamptz default now(), p_limit integer default 20)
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
       and exists (select 1 from public.campaigns c where c.mailbox_id = m.id and c.status = 'active')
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
        join public.leads l on l.campaign_id = c.id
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

-- Re-plan when a user starts or resumes a campaign, or changes the mailbox.
create function private.replan_mailbox() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_mailbox uuid := case when tg_table_name = 'mailboxes' then to_jsonb(new) ->> 'id'
                         else to_jsonb(new) ->> 'mailbox_id' end;
begin
  update public.mailboxes set next_send_at = private.plan_next_send(id, now()) where id = v_mailbox;
  return null;
end $$;

create trigger replan after update of status on public.campaigns
  for each row when (new.status = 'active' and old.status <> 'active')
  execute function private.replan_mailbox();
create trigger replan after update of paused, timezone, daily_cap on public.mailboxes
  for each row when ((old.paused and not new.paused)
                     or old.timezone <> new.timezone or old.daily_cap <> new.daily_cap)
  execute function private.replan_mailbox();

revoke all on all functions in schema private from public;
grant execute on all functions in schema private to service_role;

revoke all on function public.claim_due_leads(timestamptz, integer) from public, anon, authenticated;
revoke all on function public.record_send_result(uuid, text, text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.claim_due_leads(timestamptz, integer) to service_role;
grant execute on function public.record_send_result(uuid, text, text, text, timestamptz) to service_role;
