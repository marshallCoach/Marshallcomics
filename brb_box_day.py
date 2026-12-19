#!/usr/bin/env python3
"""brb_box_day.py — books Robert ticked "📦 Box Day" on Fast covers / Fandom will fix go into BOX_DAY.md (Dec 19).

Reads every data-fixes export (~/Downloads, repo root, processed_exports/) for answers with problem "box-day" and
lists each book once under "## From the site — 📦 Box Day ticks" in BOX_DAY.md (before "## Done"): title, issue,
volume, year, box, entry # and the reason. A book already listed is never added twice (marker <!-- bd:... -->), so a
second run changes nothing. Writes no xlsx cell.

    python3 brb_box_day.py            # report
    python3 brb_box_day.py --apply    # write BOX_DAY.md
"""
import argparse, glob, json, os, re

ROOT = os.path.dirname(os.path.abspath(__file__))
MD = os.path.join(ROOT, "BOX_DAY.md")
HEAD = "## From the site — 📦 Box Day ticks (added by brb_box_day.py)"


def s(v):
    return str(v if v is not None else "").strip()


def ticks():
    out = {}
    for d in (os.path.expanduser("~/Downloads"), ROOT, os.path.join(ROOT, "processed_exports")):
        for p in sorted(set(glob.glob(os.path.join(d, "data-fixes*.json"))) | set(glob.glob(os.path.join(d, "*_data-fixes*.json")))):
            try:
                recs = json.load(open(p))
            except Exception:  # noqa: BLE001
                continue
            for r in recs if isinstance(recs, list) else []:
                if isinstance(r, dict) and (r.get("problem") == "box-day" or s(r.get("value")).startswith("box-day:")):   # Data Fix keeps the problem id
                    k = s(r.get("entry")) or f"{s(r.get('title')).lower()}|{s(r.get('issue'))}|{s(r.get('vol')) or '1'}|{s(r.get('box'))}"
                    if k not in out or s(r.get("at")) > s(out[k].get("at")):
                        out[k] = r
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--apply", action="store_true")
    a = ap.parse_args()
    md = open(MD, encoding="utf-8").read() if os.path.exists(MD) else "# 📦 Box Day\n\n## Done\n"
    have = set(re.findall(r"<!-- bd:(.+?) -->", md))
    new = []
    for k, r in sorted(ticks().items(), key=lambda x: (s(x[1].get("title")).lower(), s(x[1].get("issue")))):
        if k in have:
            continue
        why = re.sub(r"^box-day:\s*", "", s(r.get("value"))) or "check it with the book in hand"
        ent = f", entry #{s(r.get('entry'))}" if s(r.get("entry")) else ""
        new.append(f"- [ ] **{s(r.get('title'))} #{s(r.get('issue')).lstrip('#')}** (Vol {s(r.get('vol')) or '1'}, "
                   f"{s(r.get('year')) or 'year ?'}) — box {s(r.get('box')) or '?'}{ent} — {why}. "
                   f"Ticked {s(r.get('at'))[:10]}. <!-- bd:{k} -->")
    print(f"Box Day ticks: {len(new)} new" + (f" (already listed: {len(have)})" if have else ""))
    for ln in new[:20]:
        print("  " + re.sub(r"\s*<!--.*-->", "", ln))
    if not new or not a.apply:
        return
    if HEAD not in md:
        block = f"{HEAD}\nYou ticked these on Fast covers / Fandom will fix: the online sources couldn't settle them. Write what the " \
                f"book says next to each one (title, volume, issue, year) and paste it back - Claude turns it into a y-gated fix list.\n\n"
        md = md.replace("## Done", block + "## Done", 1) if "## Done" in md else md.rstrip() + "\n\n" + block
    i = md.index(HEAD)
    j = md.find("\n## ", i + len(HEAD))
    j = len(md) if j < 0 else j
    md = md[:j].rstrip() + "\n" + "\n".join(new) + "\n\n" + md[j:].lstrip("\n")
    open(MD, "w", encoding="utf-8").write(md)
    print(f"WROTE {os.path.basename(MD)} (+{len(new)})")


if __name__ == "__main__":
    main()
