-- One user must never reach another user's data, whatever they send to the API.
begin;
create extension if not exists pgtap with schema extensions;
select plan(71);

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
select lives_ok($$update public.mailboxes set unsubscribe_text = 'Stop:'$$, 'can change the unsubscribe wording');
select throws_ok($$update public.mailboxes set unsubscribe_text = ' '$$, '23514', null, 'cannot blank the unsubscribe wording');
select throws_ok($$update public.mailboxes set timezone = 'Mars/Base'$$, '23514', null, 'rejects an unknown timezone');
select lives_ok($$update public.campaigns set status = 'active'$$, 'can start a campaign');
select throws_ok($$insert into public.leads (campaign_id, email) values ('aaaaaaaa-0000-0000-0000-000000000002', 'late@lead.invalid')$$, '23514', null, 'cannot add leads after starting');

-- Saving drafts
create function pg_temp.draft(p_mailbox text) returns jsonb language sql as $$
  select jsonb_build_object('mailbox_id', p_mailbox, 'name', 'New', 'subject', 's', 'body', 'b', 'start_date', '2027-01-01',
    'sending_days', '[1,2]'::jsonb, 'start_time', '09:00', 'end_time', '17:00', 'personal_line', true,
    'skip_shared_inboxes', false, 'one_per_company', true, 'daily_limit', 5) $$;
select results_eq($$select * from public.check_addresses(array['no-a@lead.invalid','old-a@lead.invalid','new@lead.invalid','no-b@lead.invalid','free@lead.invalid']) order by 1$$,
  $$values ('new@lead.invalid', 'in_campaign'), ('no-a@lead.invalid', 'suppressed'), ('old-a@lead.invalid', 'contacted')$$, 'checks addresses against own data only');
select is_empty($$select * from public.check_addresses(array['new@lead.invalid'], 'aaaaaaaa-0000-0000-0000-000000000002')$$, 'the draft being edited does not block itself');
select lives_ok($$select public.save_draft(pg_temp.draft('aaaaaaaa-0000-0000-0000-000000000001'),
  '[{"email":"d1@lead.invalid","fields":{"a":"1"}},{"email":"d2@lead.invalid","fields":{}}]')$$, 'saves a draft with leads');
select is((select count(*) from public.leads l join public.campaigns c on c.id = l.campaign_id where c.name = 'New' and c.status = 'draft'), 2::bigint, 'both leads are saved');
select lives_ok($$select public.save_draft(pg_temp.draft('aaaaaaaa-0000-0000-0000-000000000001') || '{"name":"Edited"}',
  '[{"email":"d2@lead.invalid","fields":{}},{"email":"d3@lead.invalid","fields":{}}]', (select id from public.campaigns where name = 'New'))$$, 'edits a draft');
select results_eq($$select l.email from public.leads l join public.campaigns c on c.id = l.campaign_id where c.name = 'Edited' order by position$$,
  array['d2@lead.invalid', 'd3@lead.invalid'], 'editing replaces the leads');
select throws_ok($$select public.save_draft(pg_temp.draft('aaaaaaaa-0000-0000-0000-000000000001') || '{"name":"Half"}',
  '[{"email":"d9@lead.invalid","fields":{}},{"email":"old-a@lead.invalid","fields":{}}]')$$, '23505', null, 'one bad lead rejects the whole save');
select is_empty($$select 1 from public.campaigns where name = 'Half'$$, 'and leaves nothing behind');
select throws_ok($$select public.save_draft(pg_temp.draft('bbbbbbbb-0000-0000-0000-000000000001'), '[{"email":"d9@lead.invalid","fields":{}}]')$$, '23503', null, 'cannot save to another mailbox');
select throws_ok($$select public.save_draft(pg_temp.draft('aaaaaaaa-0000-0000-0000-000000000001'), '[{"email":"d9@lead.invalid","fields":{}}]', 'bbbbbbbb-0000-0000-0000-000000000002')$$, '23514', null, 'cannot edit another user''s draft');
select throws_ok($$select public.save_draft(pg_temp.draft('aaaaaaaa-0000-0000-0000-000000000001'), '[{"email":"d9@lead.invalid","fields":{}}]', 'aaaaaaaa-0000-0000-0000-000000000002')$$, '23514', null, 'cannot edit a campaign that has started');
select throws_ok($$select public.save_draft(pg_temp.draft('aaaaaaaa-0000-0000-0000-000000000001'), '[]')$$, '23514', null, 'a draft needs a lead');

-- Each lead's mailbox
select is((select count(*) from public.leads l join public.campaigns c on c.id = l.campaign_id where l.mailbox_id = c.mailbox_id),
  (select count(*) from public.leads), 'a lead without a mailbox uses the campaign''s');
select throws_ok($$select public.save_draft(pg_temp.draft('aaaaaaaa-0000-0000-0000-000000000001'),
  '[{"email":"d9@lead.invalid","fields":{},"mailbox_id":"bbbbbbbb-0000-0000-0000-000000000001"}]')$$, '23503', null, 'cannot give a lead another user''s mailbox');
select throws_ok($$insert into public.leads (campaign_id, mailbox_id, email) select id, 'bbbbbbbb-0000-0000-0000-000000000001', 'd9@lead.invalid'
  from public.campaigns where name = 'Edited'$$, '23503', null, 'nor by adding it directly');
select throws_ok($$update public.leads set mailbox_id = 'aaaaaaaa-0000-0000-0000-000000000001'$$, '42501', null, 'cannot move a lead to another mailbox');

-- Starting and opting out
select throws_ok($$select public.start_campaign((select id from public.campaigns where name = 'Edited'), 3)$$, '23514', null, 'cannot start with the wrong lead count');
select throws_ok($$select public.start_campaign('bbbbbbbb-0000-0000-0000-000000000002', 1)$$, '23514', null, 'cannot start another user''s campaign');
select lives_ok($$select public.start_campaign((select id from public.campaigns where name = 'Edited'), 2)$$, 'starts with the right lead count');
select throws_ok($$select public.start_campaign((select id from public.campaigns where name = 'Edited'), 2)$$, '23514', null, 'cannot start twice');
select throws_ok($$select public.unsubscribe(gen_random_uuid())$$, '42501', null, 'cannot call unsubscribe directly');

-- Signed out -------------------------------------------------------------------
set local role anon;
set local request.jwt.claims = '{"role":"anon"}';
select throws_ok('select * from public.leads', '42501', null, 'signed out: no leads');
select throws_ok('select * from public.mailboxes', '42501', null, 'signed out: no mailboxes');
select throws_ok('select * from public.claim_due_leads()', '42501', null, 'signed out: no claiming');

select throws_ok($$select * from public.check_addresses(array['x@lead.invalid'])$$, '42501', null, 'signed out: no address checks');
select throws_ok($$select public.save_draft('{}', '[]')$$, '42501', null, 'signed out: no saving');

select throws_ok($$select public.unsubscribe(gen_random_uuid())$$, '42501', null, 'signed out: cannot call unsubscribe directly');
select throws_ok($$select public.start_campaign(gen_random_uuid(), 1)$$, '42501', null, 'signed out: cannot start a campaign');
select throws_ok('select * from public.send_history', '42501', null, 'signed out: no history');

-- Bob's data after everything Ann tried
reset role;
select is((select status from public.leads where user_id = 'bbbbbbbb-0000-0000-0000-000000000000'), 'pending', 'Bob''s lead is untouched');

select * from finish();
rollback;
