// Dec 14 (Robert): every section can be hidden. <Fold> wraps a section with a header whose chevron
// collapses it; the choice is remembered per section on this device (localStorage).
// <VolumeDivider> is the site-wide volume header: a hairline rule with the volume set like a
// chapter title, its years / issues / value, an optional completeness ring, and the same fold.
import { useState, type ReactNode } from "react";

const KEY = "brbFold_v1";
function readAll(): Record<string, boolean> { try { return JSON.parse(localStorage.getItem(KEY) || "{}"); } catch { return {}; } }

/** [open, toggle] for one section id, remembered on this device. */
export function useFold(id: string, defaultOpen = true): [boolean, () => void] {
  const [open, setOpen] = useState<boolean>(() => { const v = readAll()[id]; return v === undefined ? defaultOpen : v; });
  const toggle = () => setOpen(o => {
    const n = !o;
    try { const all = readAll(); all[id] = n; localStorage.setItem(KEY, JSON.stringify(all)); } catch { /* private mode */ }
    return n;
  });
  return [open, toggle];
}

export function Chevron({ open, onClick, label }: { open: boolean; onClick: () => void; label: string }) {
  return (
    <button type="button" className={`fold-chev${open ? " open" : ""}`} onClick={onClick} aria-expanded={open}
      aria-label={`${open ? "Hide" : "Show"} ${label}`} title={open ? `Hide ${label}` : `Show ${label}`}>
      <svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><path d="M5 7.5l5 5 5-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
    </button>
  );
}

/** A section with a title row and a chevron; collapsed sections keep only the title row. */
export function Fold({ id, title, meta, right, children, className = "", defaultOpen = true }: {
  id: string; title: ReactNode; meta?: ReactNode; right?: ReactNode; children: ReactNode; className?: string; defaultOpen?: boolean;
}) {
  const [open, toggle] = useFold(id, defaultOpen);
  const label = typeof title === "string" ? title : "section";
  return (
    <section className={`fold${open ? "" : " closed"} ${className}`}>
      <div className="fold-hd">
        <button type="button" className="fold-title" onClick={toggle} aria-expanded={open}>
          <h3>{title}</h3>{meta && <span className="fold-meta">{meta}</span>}
        </button>
        <span className="fold-right">{open && right}<Chevron open={open} onClick={toggle} label={label} /></span>
      </div>
      <div className="fold-body" aria-hidden={!open}><div className="fold-inner">{open && children}</div></div>
    </section>
  );
}

function Ring({ pct }: { pct: number }) {
  const r = 15, c = 2 * Math.PI * r;
  return (
    <span className="vd-ring" title={`${pct}% of the run`}>
      <svg viewBox="0 0 36 36" width="36" height="36" aria-hidden="true">
        <circle cx="18" cy="18" r={r} fill="none" stroke="currentColor" strokeOpacity=".14" strokeWidth="3" />
        <circle cx="18" cy="18" r={r} fill="none" stroke="url(#vdGold)" strokeWidth="3" strokeLinecap="round"
          strokeDasharray={`${(c * pct) / 100} ${c}`} transform="rotate(-90 18 18)" />
        <defs><linearGradient id="vdGold" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#e9c46a" /><stop offset="1" stopColor="#b8860b" /></linearGradient></defs>
      </svg>
      <em>{pct >= 100 ? "✓" : `${pct}%`}</em>
    </span>
  );
}

/** Site-wide volume header. `open`/`onToggle` come from useFold so the volume's issues can fold away. */
export function VolumeDivider({ vol, years, meta, pct, note, open, onToggle, label, kind }: {
  vol: string; years?: string; meta?: ReactNode; pct?: number; note?: ReactNode; open?: boolean; onToggle?: () => void;
  /** a section that isn't one of the title's own volumes (an annual, an event tie-in): its name, set in place of the number */
  label?: string; kind?: string;
}) {
  return (
    <div className={`vd${open === false ? " closed" : ""}`}>
      <div className="vd-rule" aria-hidden="true" />
      <div className="vd-row">
        <button type="button" className="vd-name" onClick={onToggle} disabled={!onToggle} aria-expanded={open}>
          <span className="vd-eyebrow">{label ? (kind || "Series") : "Volume"}</span>
          <span className={label ? "vd-num vd-label" : "vd-num"}>{label || vol}</span>
          {label && vol !== "1" && <span className="vd-years">Vol {vol}</span>}
          {years && <span className="vd-years">{years}</span>}
        </button>
        <span className="vd-meta">{meta}{note}</span>
        <span className="vd-end">
          {pct !== undefined && <Ring pct={pct} />}
          {onToggle && <Chevron open={open !== false} onClick={onToggle} label={`Volume ${vol}`} />}
        </span>
      </div>
    </div>
  );
}

/** A volume's block anywhere on the site: the divider + its content, folding from the divider.
 *  `show` false (single-volume lists) renders the content alone. */
export function VolumeSection({ id, vol, years, meta, pct, show = true, children }: {
  id: string; vol: string; years?: string; meta?: ReactNode; pct?: number; show?: boolean; children: ReactNode;
}) {
  const [open, toggle] = useFold(id);
  if (!show) return <div className="vs">{children}</div>;
  return (
    <section className="vs" data-nofold>
      <VolumeDivider vol={vol} years={years} meta={meta} pct={pct} open={open} onToggle={toggle} />
      {open && <div className="fold-inner">{children}</div>}
    </section>
  );
}
