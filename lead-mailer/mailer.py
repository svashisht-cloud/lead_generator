"""Send one personal email per lead from a GoDaddy Professional Email mailbox.

  python3 mailer.py            preview every email, send nothing
  python3 mailer.py test       send the first email to yourself only
  python3 mailer.py send       send for real (asks you to confirm)
"""
import csv
import random
import re
import smtplib
import ssl
import sys
import time
from datetime import datetime
from email.message import EmailMessage
from email.utils import formataddr, formatdate, make_msgid
from pathlib import Path

HERE = Path(__file__).resolve().parent
LOG = HERE / "sent_log.csv"
EMAIL_OK = re.compile(r"[^@\s,;<>]+@[^@\s,;<>]+\.[^@\s,;<>]+")


def load_config():
    cfg = {}
    for line in (HERE / "config.env").read_text(encoding="utf-8-sig").splitlines():
        if line.strip() and not line.strip().startswith("#"):
            key, _, value = line.partition("=")
            cfg[key.strip()] = value.strip()
    return cfg


def load_leads():
    with open(HERE / "leads.csv", newline="", encoding="utf-8-sig") as f:
        return [
            {k.strip().lower(): (v or "").strip() for k, v in row.items() if isinstance(k, str)
             and not isinstance(v, list)}
            for row in csv.DictReader(f)
        ]


def load_log():
    if not LOG.exists():
        return []
    with open(LOG, newline="", encoding="utf-8") as f:
        return list(csv.DictReader(f))


def write_log(email, status, detail=""):
    is_new = not LOG.exists()
    with open(LOG, "a", newline="", encoding="utf-8") as f:
        writer = csv.writer(f)
        if is_new:
            writer.writerow(["time", "email", "status", "detail"])
        writer.writerow([datetime.now().isoformat(timespec="seconds"), email, status, detail])


def load_opt_outs():
    path = HERE / "do_not_contact.txt"
    if not path.exists():
        return set()
    lines = path.read_text(encoding="utf-8-sig").splitlines()
    return {l.strip().lower() for l in lines if l.strip() and not l.startswith("#")}


def fill(text, lead):
    """Replace {column} with the lead's value. A blank or missing value is an error."""
    def value(match):
        key = match.group(1).lower()
        if not lead.get(key):
            raise ValueError(f"'{key}' is empty")
        return lead[key]
    return re.sub(r"\{(\w+)\}", value, text)


def build(cfg, lead):
    template = (HERE / "template.txt").read_text(encoding="utf-8-sig")
    subject, _, body = template.partition("\n")
    if not subject.lower().startswith("subject:"):
        raise SystemExit("The first line of template.txt must start with 'Subject:'")
    lead = {**lead, "postal_address": cfg.get("POSTAL_ADDRESS", "")}
    msg = EmailMessage()
    msg["From"] = formataddr((cfg["FROM_NAME"], cfg["EMAIL"]))
    msg["To"] = lead["email"]
    msg["Subject"] = fill(subject[8:].strip(), lead)
    msg["Date"] = formatdate(localtime=True)
    msg["Message-ID"] = make_msgid(domain=cfg["EMAIL"].split("@")[1])
    msg["List-Unsubscribe"] = f"<mailto:{cfg['EMAIL']}?subject=unsubscribe>"
    msg.set_content(fill(body.strip(), lead) + "\n")
    return msg


def plan(cfg):
    """Return (ready, skipped). Anyone already in the log is never emailed again."""
    done = {r["email"].lower() for r in load_log()}
    opted_out = load_opt_outs()
    ready, skipped, seen = [], [], set()
    for lead in load_leads():
        email = lead.get("email", "").lower()
        if not EMAIL_OK.fullmatch(email):
            reason = "invalid email"
        elif email in seen:
            reason = "duplicate in leads.csv"
        elif email in opted_out:
            reason = "in do_not_contact.txt"
        elif email in done:
            reason = "already in sent_log.csv"
        else:
            seen.add(email)
            try:
                ready.append((email, build(cfg, lead)))
                continue
            except ValueError as error:
                reason = str(error)
        skipped.append((email or "(no email)", reason))
    return ready, skipped


def connect(cfg):
    server = smtplib.SMTP_SSL(cfg["SMTP_HOST"], int(cfg["SMTP_PORT"]),
                              context=ssl.create_default_context(), timeout=30)
    try:
        server.login(cfg["EMAIL"], cfg["PASSWORD"])
    except Exception:
        server.close()
        raise
    return server


def show(msg):
    print("-" * 60)
    print(f"To: {msg['To']}\nSubject: {msg['Subject']}\n\n{msg.get_content()}")


def send_all(cfg, ready):
    cap = int(cfg["DAILY_CAP"])
    today = datetime.now().date().isoformat()
    used = sum(r["time"].startswith(today) for r in load_log())
    batch = ready[:max(0, cap - used)]
    if not batch:
        print(f"Nothing to send. {used} of {cap} used today, {len(ready)} leads ready.")
        return
    print(f"About to send {len(batch)} real emails ({used} of {cap} already used today).")
    if input("Type SEND to continue: ").strip() != "SEND":
        print("Cancelled. Nothing was sent.")
        return
    low, high = int(cfg["MIN_GAP_SECONDS"]), int(cfg["MAX_GAP_SECONDS"])
    for i, (email, msg) in enumerate(batch):
        if i:
            time.sleep(random.uniform(low, high))
        server = connect(cfg)  # a login failure stops here, before anything is logged
        try:
            server.send_message(msg)
        except smtplib.SMTPRecipientsRefused as error:
            write_log(email, "refused", str(error))
            print(f"[{i + 1}/{len(batch)}] refused  {email}")
            continue
        except (smtplib.SMTPException, OSError) as error:
            # It may or may not have gone out, so log it: never risk a double send.
            write_log(email, "unknown", str(error))
            raise SystemExit(f"Stopped at {email}: {error}\nCheck this one by hand.")
        finally:
            server.close()
        write_log(email, "sent", msg["Subject"])
        print(f"[{i + 1}/{len(batch)}] sent     {email}")


def main():
    mode = sys.argv[1] if len(sys.argv) > 1 else "preview"
    if mode not in ("preview", "test", "send"):
        raise SystemExit(__doc__)
    cfg = load_config()
    if mode != "preview" and not cfg.get("PASSWORD"):
        raise SystemExit("Add your mailbox password to config.env first.")
    ready, skipped = plan(cfg)

    if mode == "preview":
        for _, msg in ready:
            show(msg)
    for email, reason in skipped:
        print(f"SKIP {email}: {reason}")
    print(f"\n{len(ready)} ready, {len(skipped)} skipped.")

    try:
        if mode == "test":
            if not ready:
                raise SystemExit("No lead is ready, so there is nothing to test with.")
            msg = ready[0][1]
            msg.replace_header("To", cfg["EMAIL"])
            server = connect(cfg)
            server.send_message(msg)
            server.close()
            print(f"Test sent to {cfg['EMAIL']} only.")
        elif mode == "send":
            send_all(cfg, ready)
    except smtplib.SMTPAuthenticationError:
        raise SystemExit("Login failed. Check EMAIL and PASSWORD in config.env.")


if __name__ == "__main__":
    main()
