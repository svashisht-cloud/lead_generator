-- Starting a campaign, and opting out.

-- Start a draft, but only if it still has exactly the number of leads the user confirmed.
create function public.start_campaign(p_campaign uuid, p_expected integer) returns void
language plpgsql volatile security invoker set search_path = ''
as $$
declare
  v_pending integer;
begin
  -- The lock keeps the lead count still while it is compared.
  perform 1 from public.campaigns where id = p_campaign and status = 'draft' for update;
  if not found then
    raise exception 'This campaign has already been started or was not found' using errcode = 'check_violation';
  end if;
  select count(*) into v_pending from public.leads where campaign_id = p_campaign and status = 'pending';
  if v_pending <> p_expected then
    raise exception 'The number of leads changed to %', v_pending using errcode = 'check_violation';
  end if;
  update public.campaigns set status = 'active' where id = p_campaign;
end $$;

-- Opt out the person this token was sent to. The token is the only proof needed, so only
-- the server may call this. Repeating it is harmless. Returns false for an unknown token.
create function public.unsubscribe(p_token uuid) returns boolean
language plpgsql volatile security invoker set search_path = ''
as $$
begin
  insert into public.suppressions (user_id, email, reason)
  select user_id, email, 'unsubscribed' from public.send_history where unsubscribe_token = p_token
  on conflict do nothing;
  return exists (select 1 from public.send_history where unsubscribe_token = p_token);
end $$;

revoke all on function public.start_campaign(uuid, integer) from public, anon;
revoke all on function public.unsubscribe(uuid) from public, anon, authenticated;
grant execute on function public.start_campaign(uuid, integer) to authenticated;
grant execute on function public.unsubscribe(uuid) to service_role;
