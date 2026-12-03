// Public (no-login) pages — Dec 3 2026. #wrapped[/YYYY], #wrapped-pull, #wrapped-timeline
// render here, outside the PasswordGate, so they can be shared. "Home" leaves the public
// area and lands on the normal app, which asks for the password as usual.
import { useEffect, useState } from "react";
import Wrapped from "@/pages/Wrapped";
import PullList from "@/pages/PullList";
import ReleaseTimeline from "@/pages/ReleaseTimeline";

export type PublicRoute = { page: "wrapped" | "pull" | "timeline"; year?: number };

export function parsePublicHash(h: string): PublicRoute | null {
  const s = h.replace(/^#/, "");
  if (s === "wrapped-pull") return { page: "pull" };
  if (s === "wrapped-timeline") return { page: "timeline" };
  const m = s.match(/^wrapped(?:\/(\d{4}))?$/);
  return m ? { page: "wrapped", year: m[1] ? +m[1] : undefined } : null;
}

export default function PublicShell({ route }: { route: PublicRoute }) {
  const [r, setR] = useState(route);
  useEffect(() => setR(route), [route]);
  useEffect(() => { window.scrollTo(0, 0); }, [r.page]);
  const go = (hash: string) => { window.location.hash = hash; };
  const tab = (id: PublicRoute["page"], label: string, hash: string) =>
    <button className={r.page === id ? "on" : ""} onClick={() => go(hash)}>{label}</button>;
  return (
    <div className="pub">
      <style>{CSS}</style>
      <header className="pub-top">
        <span className="pub-brand">BRB · Comics</span>
        <nav>
          {tab("wrapped", "Wrapped", "wrapped")}
          {tab("pull", "Pull List", "wrapped-pull")}
          {tab("timeline", "Timeline", "wrapped-timeline")}
        </nav>
        <button className="pub-home" onClick={() => { history.pushState(null, "", window.location.pathname); window.dispatchEvent(new HashChangeEvent("hashchange")); }} title="Home (sign-in)">🏠 Home</button>
      </header>
      {r.page === "wrapped" && <Wrapped initYear={r.year} onYear={y => history.replaceState(null, "", `#wrapped/${y}`)} />}
      {r.page === "pull" && <div className="pub-page"><PullList guest /></div>}
      {r.page === "timeline" && <div className="pub-page"><ReleaseTimeline guest /></div>}
    </div>
  );
}

const CSS = `
.pub{min-height:100vh;background:#0b0b0c}
.pub-top{position:relative;z-index:50;display:flex;align-items:center;gap:10px;padding:8px 16px;background:#000;color:#fff;flex-wrap:wrap}
.pub-brand{font:400 1.2rem/1 'Anton',Impact,sans-serif;letter-spacing:.06em;color:#d4ff3a}
.pub-top nav{display:flex;gap:4px;flex-wrap:wrap}
.pub-top nav button,.pub-home{border:0;background:transparent;color:#fff;font:700 .85rem/1 'Inter',system-ui,sans-serif;padding:8px 10px;border-radius:999px;cursor:pointer}
.pub-top nav button.on{background:#d4ff3a;color:#000}
.pub-home{margin-left:auto;border:1px solid rgba(255,255,255,.25)}
.pub-page{background:var(--bg,#fff);min-height:100vh;padding:12px 16px}
`;
