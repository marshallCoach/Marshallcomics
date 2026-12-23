// Dec 23: small shared state (e.g. Oversize ticks) kept in one JSON file in the repo, so the phone and the laptop
// see the same thing. Uses the same browser-only GitHub token as "📤 Send to Mac" (lib/inbox). Not connected = the
// page keeps working on this browser's own copy. Commits say [skip ci], so a tick never triggers a deploy.
import { inboxToken } from "@/lib/inbox";

const REPO = "marshallCoach/Marshallcomics";
const api = (path: string) => `https://api.github.com/repos/${REPO}/contents/${path}`;
const hdr = (t: string) => ({ Authorization: `Bearer ${t}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" });

const dec = (b64: string) => new TextDecoder().decode(Uint8Array.from(atob(b64.replace(/\n/g, "")), c => c.charCodeAt(0)));
const enc = (s: string) => { const u = new TextEncoder().encode(s); let o = ""; for (const x of u) o += String.fromCharCode(x); return btoa(o); };

export async function readShared<T>(path: string): Promise<{ data: T | null; sha?: string } | null> {
  const t = inboxToken();
  if (!t) return null;
  const r = await fetch(`${api(path)}?ref=main&t=${Date.now()}`, { headers: hdr(t), cache: "no-store" });
  if (r.status === 404) return { data: null };
  if (!r.ok) throw new Error(`GitHub ${r.status}`);
  const j = (await r.json()) as { content: string; sha: string };
  return { data: JSON.parse(dec(j.content)) as T, sha: j.sha };
}

/** Read the latest, merge ours in, write - retried once if someone else wrote in between. */
export async function writeShared<T>(path: string, merge: (remote: T | null) => T, what: string): Promise<T | null> {
  const t = inboxToken();
  if (!t) return null;
  for (let attempt = 0; attempt < 2; attempt++) {
    const cur = await readShared<T>(path);
    const next = merge(cur?.data ?? null);
    const r = await fetch(api(path), { method: "PUT", headers: hdr(t),
      body: JSON.stringify({ message: `${what} [skip ci]`, content: enc(JSON.stringify(next, null, 1) + "\n"), branch: "main",
                             ...(cur?.sha ? { sha: cur.sha } : {}) }) });
    if (r.ok) return next;
    if (r.status !== 409 && r.status !== 422) throw new Error(`GitHub ${r.status}`);
  }
  throw new Error("GitHub kept changing - try again");
}
