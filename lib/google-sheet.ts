import "server-only";

const MAX_BYTES = 4_000_000;
const PRIVATE =
  "Google wouldn't share that sheet. Set it to “Anyone with the link”, or copy the cells and use Paste instead.";

/** Only the id and tab are taken from the link, so this can't be made to fetch other sites. */
export function parseSheetLink(link: string) {
  let url: URL;
  try {
    url = new URL(link.trim());
  } catch {
    return null;
  }
  const id = url.pathname.match(/^\/spreadsheets\/(?:u\/\d+\/)?d\/([A-Za-z0-9_-]{20,100})(?:\/|$)/)?.[1];
  if (url.protocol !== "https:" || url.hostname !== "docs.google.com" || !id) return null;
  const gid = `${url.search}&${url.hash.slice(1)}`.match(/[?&]gid=(\d+)/)?.[1];
  return { id, gid };
}

export async function fetchSheet(link: string): Promise<{ csv: string } | { error: string }> {
  const sheet = parseSheetLink(link);
  if (!sheet) return { error: "That isn't a Google Sheets link. Copy it from the browser's address bar." };
  let url = `https://docs.google.com/spreadsheets/d/${sheet.id}/export?format=csv${sheet.gid ? `&gid=${sheet.gid}` : ""}`;
  try {
    for (let hop = 0; hop < 4; hop++) {
      const response = await fetch(url, { redirect: "manual", cache: "no-store", signal: AbortSignal.timeout(20_000) });
      const next = response.headers.get("location");
      if (next && response.status >= 300 && response.status < 400) {
        const target = new URL(next, url);
        const allowed = target.hostname === "docs.google.com" || target.hostname.endsWith(".googleusercontent.com");
        // Private sheets redirect to the Google login page.
        if (target.protocol !== "https:" || !allowed) return { error: PRIVATE };
        url = target.href;
        continue;
      }
      if (!response.ok || !response.headers.get("content-type")?.startsWith("text/csv")) return { error: PRIVATE };

      const chunks: Uint8Array[] = [];
      let size = 0;
      for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
        size += chunk.length;
        if (size > MAX_BYTES) return { error: "That sheet is too big. Split it into smaller lists." };
        chunks.push(chunk);
      }
      return { csv: Buffer.concat(chunks).toString("utf8") };
    }
  } catch {
    // Falls through to the message below.
  }
  return { error: "Couldn't reach Google Sheets. Try again, or paste the rows instead." };
}
