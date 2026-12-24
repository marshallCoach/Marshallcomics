#!/usr/bin/env python3
"""brb_cover_yeargate.py — fill missing covers from Marvel/DC Fandom, YEAR-GATED.
For each missing-cover row it scans Vol 1..N for that title+issue and keeps the
volume whose Fandom release year matches the row's year (+/-2). This finds the
correct-era cover even when the inventory's Volume is wrong (Green Lantern 2024
etc.). Never writes a cover whose year doesn't match. Free (no CV quota)."""
import glob,os,json,re,time,urllib.parse,urllib.request,shutil,openpyxl
WIKIS=["https://marvel.fandom.com/api.php","https://dc.fandom.com/api.php"]
UA="MCI/1.0"; DELAY=1.5; MAXV=11
COVERS="covers.json"; PUBLIC="artifacts/comics-inventory/public/covers.json"
def ni(v):
    s=str(v).strip().lstrip("#")
    try:
        f=float(s);return str(int(f)) if f==int(f) else s
    except:return s
def nv(v):
    try:return str(int(float(str(v).strip())))
    except:return "1"
def yr(v):
    n=[int(t) for t in re.findall(r"\d{4}",str(v or "")) if 1900<int(t)<2100];return n[0] if n else None
_cache={}
def page(base,title,vol,issue):
    k=(base,title,vol,issue)
    if k in _cache:return _cache[k]
    out=None
    try:
        u=base+"?"+urllib.parse.urlencode({"action":"parse","page":f"{title} Vol {vol} {issue}","prop":"wikitext","format":"json","formatversion":2,"redirects":1})
        d=json.load(urllib.request.urlopen(urllib.request.Request(u,headers={"User-Agent":UA}),timeout=12))
        time.sleep(DELAY)
        wt=d.get("parse",{}).get("wikitext","")
        if wt:
            im=re.search(r"\|\s*Image1?\s*=\s*([^\n|]+\.(?:jpg|png|jpeg))",wt,re.I)
            dm=re.search(r"\|\s*(?:ReleaseDate|CoverDate|Pubyear|Year)\s*=\s*([^\n|]+)",wt)
            if im: out=(im.group(1).strip(),yr(dm.group(1)) if dm else None)
    except Exception: time.sleep(DELAY)
    _cache[k]=out; return out
def imgurl(base,fn):
    try:
        u=base+"?"+urllib.parse.urlencode({"action":"query","titles":"File:"+fn,"prop":"imageinfo","iiprop":"url","format":"json","formatversion":2})
        d=json.load(urllib.request.urlopen(urllib.request.Request(u,headers={"User-Agent":UA}),timeout=12));time.sleep(DELAY)
        for p in d.get("query",{}).get("pages",[]):
            if "imageinfo" in p: return p["imageinfo"][0]["url"].split("/revision/")[0]
    except Exception: pass
    return None
def page_url(base,title,vol,issue):
    host=base.split("//")[1].split("/")[0]
    return f"https://{host}/wiki/"+urllib.parse.quote(f"{title} Vol {vol} {issue}".replace(" ","_"),safe=":/'(),!")
def near_misses(cands,want_year):
    """Nov 30: pages that exist for this title+issue but whose year is 3+ off the sheet's.
    Only meaningful when NO volume matched - then the sheet's Year is the likely error."""
    return [c for c in cands if c["wiki_year"] and abs(c["wiki_year"]-want_year)>2]
def resolve(title,issue,want_year,hint,misses=None,wikis=None):
    vols=[hint]+[str(v) for v in range(1,MAXV) if str(v)!=hint]
    cands=[]
    for vol in vols:
        for base in (wikis or WIKIS):
            r=page(base,title,vol,issue)
            if not r: continue
            fn,py=r
            if py and abs(py-want_year)<=2:
                url=imgurl(base,fn)
                if url: return url,py,base.split("//")[1].split(".")[0],vol
            cands.append({"vol":vol,"wiki_year":py,"wiki":base.split("//")[1].split(".")[0],"url":page_url(base,title,vol,issue)})
    if misses is not None:
        misses.extend(near_misses(cands,want_year))
    return None
MISS = ".cover_yeargate_miss.json"   # Dec 24: books Fandom had no year-fitting page for - not re-scanned for 14 days


def main():
    """Dec 24: wired into brb_all (step 7h) - it never was, so a new book or a corrected Volume only got a cover when
    someone ran this by hand (22 Marvel/DC books had a right-era Fandom cover and showed none on Data Fix).
    --dry (brb_all's default until Robert has seen a run, engineering rule 2) prints what it WOULD fill, writes nothing.
    Marvel/DC rows only (one wiki per book), books a Fandom link owns are skipped (brb_lock), and misses are not
    re-scanned for 14 days so a run stays short. Safety limit: brb_guard 'cover_yeargate'."""
    import argparse, datetime, sys
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    from brb_apply_arcs import _fn_key
    from brb_lock import row_locked
    from brb_guard import check
    ap=argparse.ArgumentParser();ap.add_argument("--limit",type=int,default=0);ap.add_argument("--dry",action="store_true")
    ap.add_argument("--recheck",action="store_true",help="ignore the 14-day miss memory");a=ap.parse_args()
    covers=json.load(open(COVERS))
    x=max([f for f in glob.glob("attached_assets/comics_inventory_*.xlsx") if " copy" not in f and not os.path.basename(f).startswith("~$")],key=_fn_key)
    ws=next(w for w in openpyxl.load_workbook(x,read_only=True,data_only=True).worksheets if w.title.startswith("\u2705 Clean Inventory"))
    rows=list(ws.iter_rows(values_only=True));H=list(rows[0]);C={n:H.index(n) for n in H if n}
    def g(r,n):
        i=C.get(n);return r[i] if i is not None else None
    def has(t,iss,vol):
        for k in (f"{t}|||{iss}|||{vol}",f"{t}|||{iss}"):
            e=covers.get(k)
            if e and e.get("url"): return True
        return False
    try: miss_mem=json.load(open(MISS))
    except (OSError,ValueError): miss_mem={}
    today=datetime.date.today(); fresh=lambda d: (today-datetime.date.fromisoformat(d)).days<14
    todo=[];seen=set();locked=remembered=0
    for n,r in enumerate(rows[1:],start=2):
        t=str(g(r,'Title') or '').strip();iss=ni(g(r,'Issue #'));vol=nv(g(r,'Volume'));y=yr(g(r,'Year'))
        pub=str(g(r,'Publisher') or '').lower()
        wiki=WIKIS[0] if pub.startswith("marvel") else (WIKIS[1] if re.match(r"dc\b",pub) else None)
        if not wiki or not t or not iss or not y or has(t,iss,vol): continue
        if not re.fullmatch(r"\d+(\.\d+)?",iss): continue          # 'Foil Cover (verify issue)', 'FCBD' - no page name
        if (t,iss,vol) in seen: continue
        seen.add((t,iss,vol))
        mk=f"{t}|||{iss}|||{vol}|||{y}"
        if not a.recheck and mk in miss_mem and fresh(miss_mem[mk]): remembered+=1; continue
        if row_locked(ws,n): locked+=1; continue
        todo.append((t,iss,vol,y,wiki,mk))
    if a.limit: todo=todo[:a.limit]
    print(f"missing Marvel/DC covers to resolve (year-gated): {len(todo)}  (skipped: {locked} link-owned, {remembered} no page in the last 14 days)",flush=True)
    filled=0; conflicts=[]; would=[]
    for i,(t,iss,vol,y,wiki,mk) in enumerate(todo,1):
        miss=[]
        res=resolve(t,iss,y,vol,miss,wikis=[wiki])
        if miss:
            conflicts.append({"title":t,"issue":iss,"vol":vol,"sheet_year":y,"candidates":miss})
        if res:
            url,py,wk,fv=res
            would.append((t,iss,vol,fv,py))
            if not a.dry:
                covers[f"{t}|||{iss}|||{vol}"]={"url":url,"large":url,"date":str(py),"source":f"fandom-{wk}-yg"}
            filled+=1
        else:
            miss_mem[mk]=today.isoformat()
    for t,iss,vol,fv,py in would[:15]:
        print(f"  {'WOULD SET' if a.dry else 'SET'}  {t} #{iss} (Vol {vol}) <- Fandom Vol {fv} ({py})")
    json.dump(miss_mem,open(MISS,"w"))        # local memory only (not data): keeps report-only runs short too
    if a.dry:
        print(f"\nWOULD fill {filled}/{len(todo)} year-matched covers - REPORT ONLY (brb_all APPLY_COVER_YEARGATE=False), nothing written.",flush=True)
        print(f"Year conflicts (wiki page exists, year 3+ off): {len(conflicts)} (report only)")
        return
    check("cover_yeargate",{"covers added":filled})
    json.dump(covers,open(COVERS,"w")); shutil.copy(COVERS,PUBLIC)
    print(f"\nFilled {filled}/{len(todo)} year-matched covers.",flush=True)
    write_conflicts(conflicts, partial=bool(a.limit))
def write_conflicts(conflicts,partial=False):
    """Report only (Nov 30): books whose wiki page exists but disagrees with the sheet's Year.
    Data Fix shows them as 'Year looks wrong'; accepting queues the page link (links are truth)."""
    import csv,datetime
    if partial:
        print(f"Year conflicts: {len(conflicts)} (partial --limit run - not written)"); return
    with open("year_conflicts.csv","w",newline="") as f:
        w=csv.writer(f); w.writerow(["Title","Issue","Volume","Sheet year","Wiki year","Wiki volume","Wiki link"])
        for c in conflicts:
            for k in c["candidates"]: w.writerow([c["title"],c["issue"],c["vol"],c["sheet_year"],k["wiki_year"],k["vol"],k["url"]])
    json.dump({"date":datetime.date.today().isoformat(),"conflicts":conflicts},
              open("artifacts/comics-inventory/public/year_conflicts.json","w"),indent=1)
    print(f"Year conflicts (wiki page exists, year 3+ off): {len(conflicts)} -> year_conflicts.csv + Data Fix",flush=True)
if __name__=="__main__": main()
