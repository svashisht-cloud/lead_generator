import { afterEach, expect, test, vi } from "vitest";
import { fetchSheet, parseSheetLink } from "@/lib/google-sheet";

const ID = "1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms";
const LINK = `https://docs.google.com/spreadsheets/d/${ID}/edit?usp=sharing#gid=42`;
afterEach(() => vi.unstubAllGlobals());

test("reads the sheet and tab from a link", () => {
  expect(parseSheetLink(LINK)).toEqual({ id: ID, gid: "42" });
  expect(parseSheetLink(`https://docs.google.com/spreadsheets/u/1/d/${ID}/edit`)).toEqual({ id: ID, gid: undefined });
});
test("refuses anything that isn't a Google Sheet", () => {
  for (const bad of ["", "nope", `http://docs.google.com/spreadsheets/d/${ID}`, `https://docs.google.com.evil.test/spreadsheets/d/${ID}`, `https://evil.test/spreadsheets/d/${ID}`, "http://169.254.169.254/latest", "https://docs.google.com/document/d/" + ID])
    expect(parseSheetLink(bad), bad).toBeNull();
});
test("follows Google's redirect but no other", async () => {
  const redirect = (location: string) => new Response(null, { status: 307, headers: { location } });
  const csv = () => new Response("email\na@b.co", { headers: { "content-type": "text/csv" } });
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(redirect("https://doc-1.googleusercontent.com/x")).mockResolvedValueOnce(csv()));
  expect(await fetchSheet(LINK)).toEqual({ csv: "email\na@b.co" });
  for (const target of ["https://accounts.google.com/login", "http://169.254.169.254/", "https://evilgoogleusercontent.com/"]) {
    const mock = vi.fn().mockResolvedValueOnce(redirect(target));
    vi.stubGlobal("fetch", mock);
    expect(await fetchSheet(LINK)).toHaveProperty("error");
    expect(mock).toHaveBeenCalledTimes(1);
  }
});
