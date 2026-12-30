export type Schedule = {
  startDate: string; // YYYY-MM-DD
  days: number[]; // 1 = Monday ... 7 = Sunday
  startTime: string; // HH:MM
  endTime: string;
  dailyLimit: number | null;
};

export type Queue = Schedule & { leads: number };

const DAY = 86_400_000;
const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

/** The date and minute of the day somewhere in the world. */
export function localNow(timezone: string, now = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone, hourCycle: "h23",
      year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
    }).formatToParts(now).map((p) => [p.type, p.value]),
  );
  return { date: `${parts.year}-${parts.month}-${parts.day}`, minute: Number(parts.hour) * 60 + Number(parts.minute) };
}

type Box = { timezone: string; dailyCap: number; usedToday: number };

/** Roughly when a campaign finishes if its leads are shared evenly between these mailboxes. */
export function estimateShared(campaign: Queue, mailboxes: (Box & { ahead: Queue[] })[], now = new Date()): string | null {
  const finishes = mailboxes
    // The same shares as handing leads out in turn.
    .map((box, i) => ({ box, leads: Math.ceil((campaign.leads - i) / mailboxes.length) }))
    .filter(({ leads }) => leads > 0)
    .map(({ box, leads }) => estimateFinish({ ...campaign, leads }, box, box.ahead, now));
  if (!finishes.length || finishes.includes(null)) return null;
  return finishes.sort().at(-1)!;
}

/**
 * Roughly when `campaign` sends its last email if it starts now. `ahead` is the other active
 * campaigns on the mailbox, oldest first: they use the shared daily cap before this one does.
 * Null if it can't finish within two years.
 */
export function estimateFinish(
  campaign: Queue,
  mailbox: Box,
  ahead: Queue[],
  now = new Date(),
): string | null {
  const today = localNow(mailbox.timezone, now);
  const queues = [...ahead, campaign].map((q) => ({ ...q }));
  const mine = queues[queues.length - 1];
  if (mine.leads <= 0) return null;

  for (let i = 0; i < 730; i++) {
    const day = new Date(Date.parse(today.date) + i * DAY);
    const date = day.toISOString().slice(0, 10);
    let left = Math.max(0, mailbox.dailyCap - (i === 0 ? mailbox.usedToday : 0));
    for (const q of queues) {
      if (date < q.startDate || !q.days.includes(day.getUTCDay() || 7)) continue;
      const opens = Math.max(minutes(q.startTime), i === 0 ? today.minute : 0);
      // The scheduler runs every 5 minutes and sends one email per mailbox each time.
      const slots = Math.max(0, Math.floor((minutes(q.endTime) - opens) / 5));
      const sent = Math.min(q.leads, left, slots, q.dailyLimit ?? Infinity);
      q.leads -= sent;
      left -= sent;
    }
    if (mine.leads === 0) return date;
  }
  return null;
}
