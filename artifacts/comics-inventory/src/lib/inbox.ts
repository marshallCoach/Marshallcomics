// Dec 23 (Robert): hands-off exports. When this browser is connected (a GitHub token saved once, below), every
// pipeline export goes straight to the repo's inbox/ folder instead of ~/Downloads. The Mac job (tools/brb_auto.sh,
// every 30 min) pulls it, drops each file into ~/Downloads under its normal name (brb_inbox.py) and runs brb_all -
// so nothing has to be downloaded, moved or pasted. Not connected = the old download, unchanged.
//
// The token lives ONLY in this browser's localStorage. Make it fine-grained: this one repository, Contents read/write.

const LS_TOKEN = "brbInboxToken_v1";
const REPO = "marshallCoach/Marshallcomics";
const listeners = new Set<() => void>();

export function inboxToken(): string {
  try { return localStorage.getItem(LS_TOKEN) || ""; } catch { return ""; }
}
export function isConnected(): boolean { return !!inboxToken(); }
export function setInboxToken(t: string) {
  try { t ? localStorage.setItem(LS_TOKEN, t.trim()) : localStorage.removeItem(LS_TOKEN); } catch { /* private mode */ }
  listeners.forEach(f => f());
}
export function onInboxChange(f: () => void): () => void { listeners.add(f); return () => { listeners.delete(f); }; }

function download(blob: Blob, name: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function b64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Folder per send, so two sends with the same file name never collide; the Mac keeps the file name as is. */
export function inboxPath(name: string, now = new Date(), rand = Math.random().toString(36).slice(2, 6)): string {
  const stamp = now.toISOString().replace(/[-:]/g, "").replace("T", "_").slice(0, 15);
  return `inbox/${stamp}_${rand}/${name.replace(/[^\w.() -]+/g, "_")}`;
}

async function send(blob: Blob, name: string, token: string): Promise<void> {
  const path = inboxPath(name);
  const content = b64(new Uint8Array(await blob.arrayBuffer()));
  const r = await fetch(`https://api.github.com/repos/${REPO}/contents/${path.split("/").map(encodeURIComponent).join("/")}`, {
    method: "PUT",
    headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" },
    body: JSON.stringify({ message: `inbox: ${name} [skip ci]`, content, branch: "main" }),
  });
  if (!r.ok) {
    let why = `${r.status}`;
    try { why += " " + ((await r.json()) as { message?: string }).message; } catch { /* no body */ }
    throw new Error(why);
  }
}

/** Every pipeline export calls this. Connected: send to the Mac (falls back to a download if GitHub refuses).
 *  Not connected: download, exactly as before. */
export async function saveFile(blob: Blob, name: string): Promise<"sent" | "downloaded"> {
  const token = inboxToken();
  if (!token) { download(blob, name); return "downloaded"; }
  try {
    await send(blob, name, token);
    toast(`📤 Sent to your Mac - ${name}. It lands on the next run (within 30 min).`);
    return "sent";
  } catch (e) {
    download(blob, name);
    toast(`Couldn't send (${(e as Error).message}) - downloaded it instead, so nothing is lost.`, true);
    return "downloaded";
  }
}

export function saveJson(obj: unknown, name: string, indent = 2) {
  return saveFile(new Blob([JSON.stringify(obj, null, indent)], { type: "application/json" }), name);
}

/** Token check for the Connect card: can this token write to the repo? */
export async function checkToken(token: string): Promise<string | null> {
  try {
    const r = await fetch(`https://api.github.com/repos/${REPO}`, {
      headers: { Authorization: `Bearer ${token.trim()}`, Accept: "application/vnd.github+json" } });
    if (!r.ok) return `GitHub said ${r.status} - check the token and that it covers ${REPO}.`;
    const j = (await r.json()) as { permissions?: { push?: boolean } };
    if (j.permissions && !j.permissions.push) return "That token can read but not write - give it Contents: Read and write.";
    return null;
  } catch (e) { return `Couldn't reach GitHub (${(e as Error).message}).`; }
}

export function toast(msg: string, warn = false) {
  if (typeof document === "undefined") return;
  const el = document.createElement("div");
  el.textContent = msg;
  el.setAttribute("role", "status");
  el.style.cssText = `position:fixed;left:50%;bottom:20px;transform:translateX(-50%);z-index:9999;max-width:min(92vw,520px);
    padding:10px 14px;border-radius:10px;font:600 13px/1.35 system-ui,sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.25);
    background:${warn ? "#7c2d12" : "#14532d"};color:#fff;overflow-wrap:anywhere`;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 5000);
}
