-- Turns the scheduler on. Run once in the Supabase SQL editor, after replacing the two
-- <placeholders>. Not a migration, because it holds a secret: never commit it filled in.
--
-- To stop all sending at once:  select cron.unschedule('send-due-emails');

create extension if not exists pg_cron;
create extension if not exists pg_net;

select vault.create_secret('<CRON_SECRET, the same value as in Vercel>', 'cron_secret');
select vault.create_secret('<APP_URL, for example https://mail.example.com>', 'app_url');

select cron.schedule('send-due-emails', '*/5 * * * *', $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'app_url') || '/api/cron/send',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')),
    body := '{}'::jsonb,
    -- The default of 2 seconds is shorter than one email takes.
    timeout_milliseconds := 180000
  );
$$);

-- Run history is never cleaned up by itself.
select cron.schedule('clean-cron-history', '0 3 * * *',
  $$ delete from cron.job_run_details where end_time < now() - interval '7 days' $$);

-- Check on it later:
--   select status, return_message, start_time from cron.job_run_details order by start_time desc limit 10;
--   select status_code, content, error_msg, created from net._http_response order by created desc limit 10;
