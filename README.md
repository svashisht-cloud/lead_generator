# Outreach mailer

Sends personal emails from each user's own GoDaddy Professional Email mailbox, a few at a time, spread over days. Invite only: each user sees only their own mailboxes, campaigns and leads.

Next.js on Vercel, Supabase for the database, login and scheduler, nodemailer for sending. `lead-mailer/` is the older command-line version and is separate.

## What it guarantees

- **Nobody is emailed twice by the same user**, even across campaigns or after a campaign is deleted. The database enforces this, not just the code.
- **An unclear result is never retried.** If the connection drops mid-send, the lead becomes "Check by hand".
- **Every email has your postal address and an unsubscribe link.** Opening the link changes nothing; pressing the button does, so link scanners can't unsubscribe people.
- **Mailbox passwords are encrypted** (AES-256-GCM) with a key that is only in Vercel. They are never logged or sent to the browser.
- **A refused login pauses the mailbox at once.** So do 3 failures in a row.

## Run it on your computer

You need Node.js 22 or later and Docker.

```sh
npm install
npm run db:start               # local Supabase; prints its URL and keys
cp .env.example .env.local     # fill in using the table below, and set SMTP_FAKE=1
npm run dev                    # http://localhost:3000
npm run invite -- you@example.com --local
npm run cron:local             # in a second terminal: stands in for the scheduler
```

With `SMTP_FAKE=1` no email is sent. These let you see other results: mailbox password `wrong` (login refused), and leads whose address starts with `refused` or `timeout`.

## Environment variables

| Name | What it is |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Supabase publishable key (`sb_publishable_...`) |
| `SUPABASE_SECRET_KEY` | Supabase secret key (`sb_secret_...`). Server only |
| `MAILBOX_ENCRYPTION_KEY` | `openssl rand -base64 32`. **If it is lost or changed, every user must enter their mailbox password again** |
| `CRON_SECRET` | `openssl rand -base64 32`. Must match the copy in Supabase Vault |
| `APP_URL` | Where unsubscribe links point, such as `https://mail.example.com`. Emails already sent keep using the old address, so keep that working |
| `SMTP_FAKE` | `1` pretends to send. Local only; ignored on Vercel |

On Vercel, set all but `SMTP_FAKE` for Production, then deploy again: changes only apply to new deployments.

## Go live

1. **Supabase:** create a project. Under Authentication, turn off public sign-ups and keep email login on.
2. **Database:** `npx supabase login`, then `npx supabase db push --remote=<project ref> --dry-run` to see the changes, and again with `--yes` instead of `--dry-run` to apply them.
3. **Vercel:** set the environment variables, then `npx vercel deploy --prod`. Vercel's free plan is for non-commercial use only.
4. **Scheduler:** open [`supabase/cron.sql`](supabase/cron.sql), replace the two placeholders, and run it in the Supabase SQL editor. Don't commit the filled-in copy. It calls `/api/cron/send` every 5 minutes.

Before step 4, nothing is sent except tests to yourself.

## Invite a user

```sh
npm run invite -- person@example.com
```

This prints a one-time link. Send it to them yourself; it lets them choose a password. For someone who already has an account, the same command makes a password reset link. It uses your Supabase login, so run `npx supabase login` first. `--local` uses the local database instead. The project and site it uses are at the top of `scripts/invite.mjs`; change them if you set up your own copy.

## Running it day to day

**Stop all sending now**, in the Supabase SQL editor:

```sql
select cron.unschedule('send-due-emails');
```

To start again, run only the first `cron.schedule` statement in `supabase/cron.sql`.

**Check the scheduler:**

```sql
select status, return_message, start_time from cron.job_run_details order by start_time desc limit 10;
select status_code, content, error_msg, created from net._http_response order by created desc limit 10;
```

`401` means the two copies of the cron secret don't match.

**Change the cron secret:** update `CRON_SECRET` in Vercel and deploy, then:

```sql
select vault.update_secret((select id from vault.secrets where name = 'cron_secret'), '<new secret>');
```

**Several mailboxes in one campaign:** leads are shared out evenly when the campaign is saved, and each lead keeps its mailbox. Caps, spacing, timezone and pausing stay per mailbox, and so does the campaign's own daily limit. If one mailbox pauses, its leads wait and the others carry on. `{sender_name}` is the sending mailbox's name.

**Limits:** each mailbox sends at most one email per 5-minute run. The daily limit counts every attempt, not only successes. Supabase pauses free projects after a week without activity.

## Tests

```sh
npm run test:unit
npm run test:sql     # access rules
npm run test:db      # sending, against a mail server inside the test. CLEARS YOUR LOCAL DATABASE
npm run test:e2e     # browser tests; needs Chrome
```

No test sends real email.
