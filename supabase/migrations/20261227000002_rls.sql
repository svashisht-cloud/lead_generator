-- Who can touch what. Start from nothing, then grant only what is needed:
-- some Supabase projects grant new tables to browser roles automatically, some don't.

revoke all on all tables in schema public from anon, authenticated, service_role;
revoke all on all functions in schema private from public;

alter table public.mailboxes       enable row level security;
alter table public.mailbox_secrets enable row level security;
alter table public.campaigns       enable row level security;
alter table public.leads           enable row level security;
alter table public.suppressions    enable row level security;
alter table public.send_history    enable row level security;

-- The server role bypasses RLS, but still needs grants.
grant usage on schema private to service_role;
grant execute on all functions in schema private to service_role;
grant select, insert, update, delete on all tables in schema public to service_role;

-- Check constraints run as the signed-in user, so they need this one function.
grant usage on schema private to authenticated;
grant execute on function private.is_email(text) to authenticated;

-- user_id is never writable from the browser: it always defaults to auth.uid().

-- Mailboxes are created by the server after it proves the login works. They can't be
-- deleted, because that would reset the daily cap.
grant select on public.mailboxes to authenticated;
grant update (from_name, postal_address, timezone, daily_cap, paused) on public.mailboxes to authenticated;
create policy "read own" on public.mailboxes for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "update own" on public.mailboxes for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

-- mailbox_secrets: no grants and no policies, on purpose.

grant select, delete on public.campaigns to authenticated;
grant insert (mailbox_id, name, subject, body, start_date, sending_days, start_time, end_time)
  on public.campaigns to authenticated;
grant update (mailbox_id, name, subject, body, start_date, sending_days, start_time, end_time, status)
  on public.campaigns to authenticated;
create policy "read own" on public.campaigns for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "insert own" on public.campaigns for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy "update own" on public.campaigns for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "delete own unless active" on public.campaigns for delete to authenticated
  using ((select auth.uid()) = user_id and status <> 'active');

-- Status and results are written only by the server.
grant select, delete on public.leads to authenticated;
grant insert (campaign_id, email, fields) on public.leads to authenticated;
create policy "read own" on public.leads for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "insert own" on public.leads for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy "delete own unsent" on public.leads for delete to authenticated
  using ((select auth.uid()) = user_id and status = 'pending');

-- View and add only: an opt-out can't be undone from the browser.
grant select on public.suppressions to authenticated;
grant insert (email, reason) on public.suppressions to authenticated;
create policy "read own" on public.suppressions for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "insert own" on public.suppressions for insert to authenticated
  with check ((select auth.uid()) = user_id);

-- Read-only, without the unsubscribe token.
grant select (user_id, email, mailbox_id, attempted_at, outcome) on public.send_history to authenticated;
create policy "read own" on public.send_history for select to authenticated
  using ((select auth.uid()) = user_id);
