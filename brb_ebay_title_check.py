#!/usr/bin/env python3
"""brb_ebay_title_check.py -- do our eBay titles use the words real sold listings use? (Dec 8, READ-ONLY)

For the N most valuable books in scope (default 25) it searches eBay SOLD listings for "<Title> #<issue> comic <year>",
keeps the listings that are really this book (same comp filter as pricing, title naming a year within 1), and reports:
  * coverage  - how many of our title's words appear in those sold titles (do we talk like the sellers who sold it?)
  * missing   - words that 30%+ of the sold titles use and our title doesn't (e.g. Newsstand, 1st Print, Key)
  * price     - the sold median vs our sheet price (a quick sanity check that the comps are the high-value book)
Needs EBAY_APP_ID / EBAY_CERT_ID (~/.zshrc). Nothing is written.

    python3 brb_ebay_title_check.py            # top 25 by value
    python3 brb_ebay_title_check.py --top 50
"""
import argparse, collections, os, re, sys, time

ROOT = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, ROOT)
from brb_apply_arcs import newest_xlsx, INV                  # noqa: E402
import brb_ebay_titles as T                                   # noqa: E402
import brb_ebay_volume_reprice as R                           # noqa: E402

STOP = {"the", "of", "a", "and", "comic", "comics", "book", "#", "&", "-", "w", "with", "in", "on", "for", "by", "to", "is"}


def words(s):
    return [w for w in re.findall(r"[a-z0-9:.']+", str(s or "").lower()) if w not in STOP and len(w) > 1]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--top", type=int, default=25)
    a = ap.parse_args()
    import openpyxl
    import brb_ebay_pricing as P
    wb = openpyxl.load_workbook(newest_xlsx(), read_only=True, data_only=True)
    ws = [w for w in wb.worksheets if w.title.startswith(INV)][-1]
    rows = ws.iter_rows(values_only=True)
    H = [str(h).strip() if h is not None else "" for h in next(rows)]
    g = lambda r, n: r[H.index(n)] if n in H else None
    need = ["Title", "Issue #", "Year", "Publisher", "Condition", "Signed?", "Signed By", "1st Appearances", "Key Issue?",
            "Key Issue — Why", "Seller Notes / Variants / Caveats", "Cover Artist", "Writer(s)", "Artist(s)"]
    books = []
    for r in rows:
        if not g(r, "Title"):
            continue
        price = 0.0
        for n in ("eBay Median Sold $", "Est. Raw Value (NM) $"):
            m = re.search(r"\d+(?:\.\d+)?", str(g(r, n) or "").replace(",", ""))
            if m and float(m.group()) > 0:
                price = float(m.group()); break
        row = {n: g(r, n) for n in need + ["Story Arc"]}
        title = str(g(r, "eBay Title") or "").strip() or T.title_for(row)
        books.append((price, row, title))
    books.sort(key=lambda b: -b[0])
    token = None if R.FAKE else P._get_oauth_token()
    if not R.FAKE and not token:
        sys.exit("ERROR: no eBay token - check EBAY_APP_ID / EBAY_CERT_ID in ~/.zshrc (source ~/.zshrc)")
    tot_cov, n_ok, miss_all = 0.0, 0, collections.Counter()
    print(f"{'value':>7}  cover  sold-med  title  /  words sellers use that we don't")
    for price, row, title in books[:a.top]:
        y = (re.match(r"\d{4}", str(row["Year"] or "")) or [""])[0]
        items, err = R.listings(str(row["Title"]), row["Issue #"], y, token)
        if err:
            print(f"  ! {title}: {err}"); continue
        iss = P.issue_query_str(row["Issue #"])
        keep = [(t, p) for t, p in items if P.comp_title_ok(t, iss, y) and
                (not P._years_in(t) or not y or min(abs(z - int(y)) for z in P._years_in(t)) <= 1)][:20]
        if not keep:
            print(f"{price:>7.0f}    -         -   {title}   (no sold listings matched)"); continue
        ours = set(words(title))
        freq = collections.Counter(w for t, _ in keep for w in set(words(t)))
        cov = sum(1 for w in ours if freq[w]) / max(1, len(ours))
        missing = [w for w, c in freq.most_common() if c / len(keep) >= 0.3 and w not in ours and not w.isdigit()][:6]
        med = sorted(p for _, p in keep)[len(keep) // 2]
        tot_cov += cov; n_ok += 1; miss_all.update(missing)
        print(f"{price:>7.0f}  {cov:>4.0%}  {med:>8.2f}  {title}\n{'':>27}missing: {', '.join(missing) or '-'}   ({len(keep)} sold)")
        if not R.FAKE:
            time.sleep(0.6)
    if n_ok:
        print(f"\naverage word coverage: {tot_cov / n_ok:.0%} over {n_ok} books")
        print("words sold listings use most that our titles lack: " + ", ".join(f"{w} ({c})" for w, c in miss_all.most_common(12)))


if __name__ == "__main__":
    main()
