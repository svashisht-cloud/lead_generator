// Prints a one-time link to set a password. Works for new users and forgotten passwords.
//
//   npm run invite -- someone@example.com            cloud project
//   npm run invite -- someone@example.com --local    local Supabase
//
// The secret key is read from your Supabase CLI login each time and never saved.
import { execFileSync } from "node:child_process";
import { createClient } from "@supabase/supabase-js";

const PROJECT_REF = "bezaoiwvehomnpjmeyav";

const args = process.argv.slice(2);
const local = args.includes("--local");
const email = args.find((a) => !a.startsWith("--"))?.trim().toLowerCase();
const appUrl = process.env.APP_URL ?? (local ? "http://localhost:3000" : "https://outreach-mailer-three.vercel.app");

if (!email?.includes("@")) {
  console.error("Usage: npm run invite -- someone@example.com [--local]");
  process.exit(1);
}

const supabase = (...a) =>
  JSON.parse(execFileSync("npx", ["supabase", ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));

function connection() {
  if (local) {
    const status = supabase("status", "-o", "json");
    return [status.API_URL, status.SECRET_KEY];
  }
  const keys = supabase("projects", "api-keys", `--remote=${PROJECT_REF}`, "--reveal", "--output", "json");
  const secret = keys.find((k) => k.api_key?.startsWith("sb_secret_"))?.api_key;
  if (!secret) throw new Error("No secret key found. Run: npx supabase login");
  return [`https://${PROJECT_REF}.supabase.co`, secret];
}

const [url, secret] = connection();
const { auth } = createClient(url, secret, { auth: { persistSession: false } });

let type = "invite";
let { data, error } = await auth.admin.generateLink({ type, email });
if (error?.code === "email_exists") {
  type = "recovery";
  ({ data, error } = await auth.admin.generateLink({ type, email }));
}
if (error) {
  console.error(`Failed: ${error.message}`);
  process.exit(1);
}

console.log(`${type === "invite" ? "Invite" : "Password reset"} link for ${email}:\n`);
console.log(`${appUrl}/auth/confirm?type=${type}&token_hash=${data.properties.hashed_token}\n`);
console.log("It works once and expires in 1 hour. Send it privately: anyone with it can set the password.");
