-- One user must never reach another user's data, whatever they send to the API.
begin;
create extension if not exists pgtap with schema extensions;
select plan(43);

-- Fixtures: Ann and Bob, each with a mailbox, secret, campaign, lead, history and suppression.
insert into auth.users (id, email) values
  ('aaaaaaaa-0000-0000-0000-000000000000', 'ann@test.invalid'),
  ('bbbbbbbb-0000-0000-0000-000000000000', 'bob@test.invalid');
insert into public.mailboxes (id, user_id, email, from_name, postal_address, timezone) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000000', 'ann@mail.invalid', 'Ann', '1 A St', 'UTC'),
  ('bbbbbbbb-0000-0000-0000-000000000001', 'bbbbbbbb-0000-0000-0000-000000000000', 'bob@mail.invalid', 'Bob', '1 B St', 'UTC');
insert into public.mailbox_secrets (mailbox_id, encrypted_password) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'a'), ('bbbbbbbb-0000-0000-0000-000000000001', 'b');
insert into public.campaigns (id, user_id, mailbox_id, name, subject, body, start_date) values
  ('aaaaaaaa-0000-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-000000000000', 'aaaaaaaa-0000-0000-0000-000000000001', 'A', 's', 'b', '2027-01-01'),
  ('bbbbbbbb-0000-0000-0000-000000000002', 'bbbbbbbb-0000-0000-0000-000000000000', 'bbbbbbbb-0000-0000-0000-000000000001', 'B', 's', 'b', '2027-01-01');
insert into public.leads (user_id, campaign_id, email) values
  ('aaaaaaaa-0000-0000-0000-000000000000', 'aaaaaaaa-0000-0000-0000-000000000002', 'x@lead.invalid'),
  ('bbbbbbbb-0000-0000-0000-000000000000', 'bbbbbbbb-0000-0000-0000-000000000002', 'x@lead.invalid');
insert into public.suppressions (user_id, email) values
  ('aaaaaaaa-0000-0000-0000-000000000000', 'no-a@lead.invalid'),
  ('bbbbbbbb-0000-0000-0000-000000000000', 'no-b@lead.invalid');
insert into public.send_history (user_id, email, mailbox_id, claim_id, attempted_at, outcome) values
  ('aaaaaaaa-0000-0000-0000-000000000000', 'old-a@lead.invalid', 'aaaaaaaa-0000-0000-0000-000000000001', gen_random_uuid(), now(), 'sent'),
  ('bbbbbbbb-0000-0000-0000-000000000000', 'old-b@lead.invalid', 'bbbbbbbb-0000-0000-0000-000000000001', gen_random_uuid(), now(), 'sent');

select is((select count(*) from pg_class c where c.relnamespace = 'public'::regnamespace
            and c.relkind in ('r', 'p') and not c.relrowsecurity), 0::bigint,
  'every public table has row level security');

-- Ann, signed in ---------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-0000-0000-000000000000","role":"authenticated"}';

select results_eq('select email from public.mailboxes', array['ann@mail.invalid'], 'sees only own mailbox');
select results_eq('select name from public.campaigns', array['A'], 'sees only own campaigns');
select is((select count(*) from public.leads), 1::bigint, 'sees only own leads');
select results_eq('select email from public.suppressions', array['no-a@lead.invalid'], 'sees only own suppressions');
select results_eq('select email from public.send_history', array['old-a@lead.invalid'], 'sees only own history');

select throws_ok('select * from public.mailbox_secrets', '42501', null, 'cannot read encrypted passwords');
select throws_ok('select unsubscribe_token from public.send_history', '42501', null, 'cannot read unsubscribe tokens');
select throws_ok('select * from public.claim_due_leads()', '42501', null, 'cannot claim leads');
select throws_ok($$select public.record_send_result(gen_random_uuid(), 'sent')$$, '42501', null, 'cannot record results');

select is_empty($$update public.mailboxes set from_name = 'x' where user_id <> auth.uid() returning id$$, 'cannot change another mailbox');
select is_empty($$update public.campaigns set name = 'x' where user_id <> auth.uid() returning id$$, 'cannot change another campaign');
select is_empty($$delete from public.campaigns where user_id <> auth.uid() returning id$$, 'cannot delete another campaign');
select is_empty($$delete from public.leads where user_id <> auth.uid() returning id$$, 'cannot delete another lead');

select throws_ok($$insert into public.campaigns (mailbox_id, name, start_date)
  values ('bbbbbbbb-0000-0000-0000-000000000001', 'x', '2027-01-01')$$, '23503', null, 'cannot use another mailbox');
select throws_ok($$update public.campaigns set mailbox_id = 'bbbbbbbb-0000-0000-0000-000000000001'$$, '23503', null, 'cannot move a campaign to another mailbox');
select throws_ok($$insert into public.leads (campaign_id, email)
  values ('bbbbbbbb-0000-0000-0000-000000000002', 'y@lead.invalid')$$, '23503', null, 'cannot add leads to another campaign');
select throws_ok($$insert into public.leads (user_id, campaign_id, email)
  values ('bbbbbbbb-0000-0000-0000-000000000000', 'bbbbbbbb-0000-0000-0000-000000000002', 'y@lead.invalid')$$, '42501', null, 'cannot set user_id on a lead');
select throws_ok($$insert into public.suppressions (user_id, email)
  values ('bbbbbbbb-0000-0000-0000-000000000000', 'y@lead.invalid')$$, '42501', null, 'cannot suppress for another user');

select throws_ok($$update public.leads set status = 'pending'$$, '42501', null, 'cannot reset a lead');
select throws_ok($$update public.mailboxes set next_send_at = null$$, '42501', null, 'cannot change next_send_at');
select throws_ok($$update public.mailboxes set consecutive_failures = 0$$, '42501', null, 'cannot change the failure count');
select throws_ok($$delete from public.mailboxes$$, '42501', null, 'cannot delete a mailbox to reset the cap');
select throws_ok($$delete from public.send_history$$, '42501', null, 'cannot delete history');
select throws_ok($$delete from public.suppressions$$, '42501', null, 'cannot remove an opt-out');
select throws_ok($$insert into public.mailboxes (email, from_name, postal_address, timezone)
  values ('z@mail.invalid', 'z', 'z', 'UTC')$$, '42501', null, 'cannot add a mailbox without the server');

-- What Ann is allowed to do, including the address rules
select lives_ok($$insert into public.leads (campaign_id, email) values ('aaaaaaaa-0000-0000-0000-000000000002', '  New@Lead.Invalid ')$$, 'can add a lead');
select is((select count(*) from public.leads where email = 'new@lead.invalid'), 1::bigint, 'email is trimmed and lowercased');
select throws_ok($$insert into public.leads (campaign_id, email) values ('aaaaaaaa-0000-0000-0000-000000000002', 'X@LEAD.invalid')$$, '23505', null, 'rejects a duplicate in other letter case');
select throws_ok($$insert into public.leads (campaign_id, email) values ('aaaaaaaa-0000-0000-0000-000000000002', 'old-a@lead.invalid')$$, '23505', null, 'rejects an address already contacted');
select throws_ok($$insert into public.leads (campaign_id, email) values ('aaaaaaaa-0000-0000-0000-000000000002', 'no-a@lead.invalid')$$, '23514', null, 'rejects a suppressed address');
select throws_ok($$insert into public.leads (campaign_id, email) values ('aaaaaaaa-0000-0000-0000-000000000002', E'a@b.co\nBcc: c@d.co')$$, '23514', null, 'rejects header injection');
select lives_ok($$insert into public.leads (campaign_id, email) values ('aaaaaaaa-0000-0000-0000-000000000002', 'old-b@lead.invalid')$$, 'another user''s history does not block a lead');
select lives_ok($$insert into public.suppressions (email) values ('X@lead.invalid')$$, 'can add a suppression');
select is((select status from public.leads where email = 'x@lead.invalid'), 'skipped', 'suppressing skips the pending lead');
select lives_ok($$update public.mailboxes set daily_cap = 5$$, 'can change the cap');
select throws_ok($$update public.mailboxes set timezone = 'Mars/Base'$$, '23514', null, 'rejects an unknown timezone');
select lives_ok($$update public.campaigns set status = 'active'$$, 'can start a campaign');
select throws_ok($$insert into public.leads (campaign_id, email) values ('aaaaaaaa-0000-0000-0000-000000000002', 'late@lead.invalid')$$, '23514', null, 'cannot add leads after starting');

-- Signed out -------------------------------------------------------------------
set local role anon;
set local request.jwt.claims = '{"role":"anon"}';
select throws_ok('select * from public.leads', '42501', null, 'signed out: no leads');
select throws_ok('select * from public.mailboxes', '42501', null, 'signed out: no mailboxes');
select throws_ok('select * from public.claim_due_leads()', '42501', null, 'signed out: no claiming');

-- Bob's data after everything Ann tried
reset role;
select is((select status from public.leads where user_id = 'bbbbbbbb-0000-0000-0000-000000000000'), 'pending', 'Bob''s lead is untouched');

select * from finish();
rollback;
