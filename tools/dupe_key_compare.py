#!/usr/bin/env python3
"""Dec 30 (report-only): duplicate groups under the OLD keys vs brb_keys, so the move can be reviewed before it lands.
  validator  = brb_validate CHECK 6b / brb_flag_dups: title.lower() | issue | year             (no volume)
  site       = lib/dupes.ts dupeKey:                  title.lower() | issue | volume | year
  brb_keys   = book_key:                              title_key | issue_key | volume_key | year_key
Numbered boxes only (CC / status / UNKNOWN never count). Writes dupe_key_compare_1230.json.
"""
import collections, json, os, re, sys
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
from brb_keys import book_key  # noqa: E402

t = open(os.path.join(ROOT, "artifacts/comics-inventory/src/data/data3.ts"), encoding="utf-8").read()
a, b = t.find("comics: ["), t.find("\n  ],\n  boxes")
rows = [dict(re.findall(r"(?<![\w])(\w+): `([^`]*)`", r)) for r in t[a:b].split("\n  {")[1:]]
rows = [d for d in rows if re.fullmatch(r"\d+", d.get("Box", "").strip())]
ni = lambda v: re.sub(r"\.0$", "", str(v).strip().lstrip("#"))
K = {
    "validator": lambda d: (d.get("Title", "").strip().lower(), ni(d.get("Issue", "")), d.get("Year", "")[:4]),
    "site": lambda d: (d.get("Title", "").strip().lower(), ni(d.get("Issue", "")), (d.get("Volume") or "1").strip(), d.get("Year", "")[:4]),
    "brb_keys": lambda d: book_key(d.get("Title"), d.get("Issue"), d.get("Volume"), d.get("Year")),
}
G = {}
for name, f in K.items():
    g = collections.defaultdict(list)
    for d in rows:
        g[f(d)].append(d)
    G[name] = {k: v for k, v in g.items() if len(v) > 1}
    print(f"{name:9} duplicate groups {len(G[name]):4}  spare copies {sum(len(v) - 1 for v in G[name].values()):4}")
ent = lambda grp: frozenset(d.get("Entry") or f"{d['Title']}|{d['Issue']}|{d['Box']}" for d in grp)
sv, sb = {ent(v) for v in G["validator"].values()}, {ent(v) for v in G["brb_keys"].values()}
ss = {ent(v) for v in G["site"].values()}
fake = [v for v in G["validator"].values() if ent(v) not in sb and not any(ent(v) <= s for s in sb)]
hidden = [v for v in G["brb_keys"].values() if not any(ent(v) <= s for s in sv)]
hidden_site = [v for v in G["brb_keys"].values() if not any(ent(v) <= s for s in ss)]
lab = lambda v: sorted({f"{d['Title']} #{d['Issue']} v{d.get('Volume') or '1'} {d.get('Year', '')[:4]} box {d['Box']}" for d in v})
print(f"\nvalidator groups that are really different VOLUMES (fake dupes brb_keys splits): {len(fake)}")
for v in fake[:6]: print("   ", lab(v))
print(f"brb_keys groups the validator misses (same book, different spelling): {len(hidden)}")
for v in hidden[:8]: print("   ", lab(v))
print(f"brb_keys groups the SITE misses: {len(hidden_site)}")
json.dump({"fake_validator": [lab(v) for v in fake], "hidden_from_validator": [lab(v) for v in hidden],
           "hidden_from_site": [lab(v) for v in hidden_site]}, open(os.path.join(ROOT, "dupe_key_compare_1230.json"), "w"), indent=1)
