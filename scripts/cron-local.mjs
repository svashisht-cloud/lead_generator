// Stands in for the Supabase scheduler during local testing: npm run cron:local
// Runs every 10 seconds and skips the wait between emails, so you can watch it work.
// Campaigns still only send inside their sending days and hours.
import pg from "pg";

if (process.env.SMTP_FAKE !== "1" || !process.env.NEXT_PUBLIC_SUPABASE_URL?.includes("127.0.0.1")) {
  console.error("Refusing to run: this is only for the local database with SMTP_FAKE=1.");
  process.exit(1);
}
const db = new pg.Pool({ connectionString: "postgresql://postgres:postgres@127.0.0.1:54322/postgres" });
console.log("Local scheduler running, with fake email. Press Ctrl+C to stop.");
for (;;) {
  try {
    await db.query("update mailboxes set next_send_at = null where not paused");
    const response = await fetch("http://localhost:3000/api/cron/send", {
      method: "POST",
      headers: { authorization: `Bearer ${process.env.CRON_SECRET}` },
    });
    console.log(new Date().toLocaleTimeString(), response.status, JSON.stringify(await response.json()));
  } catch (error) {
    console.log("Is the app running? (npm run dev)", error.message);
  }
  await new Promise((done) => setTimeout(done, 10_000));
}
