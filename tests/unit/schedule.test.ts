import { expect, test } from "vitest";
import { estimateFinish, estimateShared, localNow, type Queue } from "@/lib/schedule";

const box = { timezone: "UTC", dailyCap: 10, usedToday: 0 };
const q = (o: Partial<Queue> = {}): Queue =>
  ({ startDate: "2027-01-01", days: [1, 2, 3, 4, 5], startTime: "09:00", endTime: "17:00", dailyLimit: null, leads: 25, ...o });
const MON = new Date("2027-01-04T08:00:00Z");

test("spreads over sending days and skips weekends", () => {
  expect(estimateFinish(q(), box, [], MON)).toBe("2027-01-06");
  expect(estimateFinish(q({ leads: 51 }), box, [], MON)).toBe("2027-01-11");
  expect(estimateFinish(q({ startDate: "2027-01-08" }), box, [], MON)).toBe("2027-01-12");
});
test("counts the campaign limit, today's sends, a closed window and campaigns ahead", () => {
  expect(estimateFinish(q({ dailyLimit: 5 }), box, [], MON)).toBe("2027-01-08");
  expect(estimateFinish(q({ leads: 10 }), { ...box, usedToday: 5 }, [], MON)).toBe("2027-01-05");
  expect(estimateFinish(q({ leads: 10 }), box, [], new Date("2027-01-04T18:00:00Z"))).toBe("2027-01-05");
  expect(estimateFinish(q({ leads: 10 }), box, [q({ leads: 20 })], MON)).toBe("2027-01-06");
  expect(estimateFinish(q({ leads: 10 }), box, [q({ leads: 20, dailyLimit: 5 })], MON)).toBe("2027-01-05");
});
test("uses the mailbox's own date", () => {
  expect(localNow("Pacific/Auckland", new Date("2027-01-03T20:00:00Z"))).toEqual({ date: "2027-01-04", minute: 540 });
});
test("shared between mailboxes, it finishes when the slowest one does", () => {
  const free = { ...box, ahead: [] };
  expect(estimateShared(q({ leads: 30 }), [free], MON)).toBe("2027-01-06");
  expect(estimateShared(q({ leads: 30 }), [free, free, free], MON)).toBe("2027-01-04");
  expect(estimateShared(q({ leads: 31 }), [free, free, free], MON)).toBe("2027-01-05");
  expect(estimateShared(q({ leads: 30 }), [free, { ...free, dailyCap: 5 }, free], MON)).toBe("2027-01-05");
  expect(estimateShared(q({ leads: 30 }), [free, { ...free, ahead: [q({ leads: 20 })] }, free], MON)).toBe("2027-01-06");
  expect(estimateShared(q({ leads: 1 }), [free, free], MON)).toBe("2027-01-04");
});
