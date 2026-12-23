import { useEffect, useState } from "react";
import { checkToken, isConnected, onInboxChange, setInboxToken } from "@/lib/inbox";

/** Re-renders when this browser connects / disconnects, so buttons can say "📤 Send to Mac". */
export function useMacLink(): boolean {
  const [on, setOn] = useState(isConnected());
  useEffect(() => onInboxChange(() => setOn(isConnected())), []);
  return on;
}

/** Export button label: "📤 Send to Mac" once connected, the old "⬇ Export" otherwise. */
export function exportLabel(on: boolean, n?: number): string {
  const c = n ? ` (${n})` : "";
  return on ? `📤 Send to Mac${c}` : `⬇ Export${c}`;
}

/** The one-time connect card (Dec 23, hands-off setup). */
export default function MacLink() {
  const on = useMacLink();
  const [tok, setTok] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const box: React.CSSProperties = { border: "1px solid var(--border, #d4d4d8)", borderRadius: 10, padding: "8px 12px",
    margin: "8px 0", fontSize: 13, lineHeight: 1.4, maxWidth: "100%", boxSizing: "border-box", overflowWrap: "anywhere" };
  if (on) {
    return (
      <div style={box}>
        📤 <b>Connected to your Mac</b> - every export goes straight to GitHub and lands on the next run (within 30 min).{" "}
        <button style={{ fontSize: 12 }} onClick={() => { if (confirm("Disconnect this browser? Exports will download again.")) setInboxToken(""); }}>
          Disconnect</button>
      </div>
    );
  }
  const save = async () => {
    setBusy(true); setMsg(null);
    const err = await checkToken(tok);
    setBusy(false);
    if (err) { setMsg(err); return; }
    setInboxToken(tok); setTok("");
  };
  return (
    <details style={box}>
      <summary style={{ cursor: "pointer", fontWeight: 600 }}>📤 Send exports straight to your Mac (no downloads)</summary>
      <ol style={{ margin: "6px 0", paddingLeft: 20 }}>
        <li>GitHub → Settings → Developer settings → Fine-grained tokens → Generate.</li>
        <li>Repository access: only <b>Marshallcomics</b>. Permissions: <b>Contents: Read and write</b>. Expiry: 1 year.</li>
        <li>Paste it here once. It stays in this browser only - never on the site or in the repo.</li>
      </ol>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        <input type="password" value={tok} onChange={e => setTok(e.target.value)} placeholder="github_pat_..."
          style={{ flex: "1 1 180px", minWidth: 0, padding: "4px 6px" }} autoComplete="off" />
        <button onClick={save} disabled={!tok.trim() || busy}>{busy ? "Checking…" : "Connect"}</button>
      </div>
      {msg && <div style={{ color: "#b91c1c", marginTop: 4 }}>{msg}</div>}
    </details>
  );
}
