import { writeFileSync, readFileSync, readdirSync, statSync, copyFileSync, existsSync } from 'fs';
import { execSync } from 'child_process';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const ExcelJS = require('exceljs');

// ── Refuse to reingest while the overnight fill script is running ─────────────
// It holds writer/artist fills in memory and only checkpoints every 25 titles
// (to a NEW file, not the source xlsx) - reingesting mid-run just re-reads the
// stale xlsx, and killing it to "fix" that destroys unsaved in-memory progress.
try {
  // Bracket the first letter so the pgrep pattern text itself doesn't contain
  // the literal string "run_overnight_v2.py" — otherwise pgrep -f matches the
  // shell running this very check (its own command line), a false positive that
  // blocks every reingest on Linux. "[r]un…" still matches a real process.
  const pids = execSync('pgrep -f "[r]un_overnight_v2.py"', { encoding: 'utf8' }).trim();
  if (pids) {
    console.error('\n⚠ REFUSING TO REINGEST — run_overnight_v2.py is currently running.\n');
    console.error(`  PID(s): ${pids.split('\n').join(', ')}`);
    console.error('  Reingesting now would just re-read the stale xlsx (the running');
    console.error('  script has not written its fills yet - it only checkpoints every');
    console.error('  25 titles, to a new file, not this one).\n');
    console.error('  Before killing it: check how many titles it has processed against');
    console.error('  its checkpoint interval, or you will lose unsaved progress.\n');
    process.exit(1);
  }
} catch {
  // pgrep exits non-zero (and throws) when no process matches - that's the
  // normal "nothing running" case, not an error.
}

// Auto-detect the newest comics_inventory*.xlsx in attached_assets/ (supports X_ prefix)
const xlsxFiles = readdirSync('attached_assets')
  .filter(f => f.includes('comics_inventory') && f.endsWith('.xlsx') && !f.startsWith('~$'))
  .map(f => ({ f, mtime: statSync(`attached_assets/${f}`).mtimeMs }))
  .sort((a, b) => b.mtime - a.mtime);
if (!xlsxFiles.length) { console.error('No comics_inventory*.xlsx found in attached_assets/'); process.exit(1); }
const XLSX_FILE = `attached_assets/${xlsxFiles[0].f}`;
console.log(`Using: ${XLSX_FILE}`);

function cellValueToString(v, defval = '') {
  if (v === null || v === undefined) return defval;
  if (typeof v === 'object') {
    if (v instanceof Date) return v.toISOString().slice(0, 10);
    if (v.text !== undefined) return String(v.text);
    if (v.result !== undefined) return String(v.result);
    if (v.error !== undefined) return defval;
    return String(v);
  }
  return String(v);
}

function worksheetToArrays(worksheet, defval = '') {
  const rows = [];
  let maxCol = 0;
  worksheet.eachRow({ includeEmpty: true }, (row) => {
    const vals = row.values; // 1-indexed, index 0 is null
    const arr = [];
    for (let c = 1; c < vals.length; c++) {
      arr.push(cellValueToString(vals[c], defval));
    }
    maxCol = Math.max(maxCol, arr.length);
    rows.push(arr);
  });
  for (const row of rows) {
    while (row.length < maxCol) row.push(defval);
  }
  return rows;
}

const wb = new ExcelJS.Workbook();
await wb.xlsx.readFile(XLSX_FILE);

// ── COMICS ───────────────────────────────────────────────────────────────────
// A workbook can carry several "✅ Clean Inventory <MMDD_HHMM>" snapshot tabs;
// the newest is appended LAST in tab order. Take the last match (not the first)
// so we ingest the freshest pass — the first one is the oldest snapshot.
const invSheets = wb.worksheets.filter(ws => ws.name.startsWith('✅ Clean Inventory'));
const comicsSheet = invSheets[invSheets.length - 1];
if (!comicsSheet) {
  console.error('Cannot find inventory sheet. Available sheets:');
  wb.worksheets.forEach(ws => console.error(' ', ws.name));
  process.exit(1);
}
if (invSheets.length > 1) {
  console.log(`Found ${invSheets.length} Clean Inventory tabs; using newest: ${comicsSheet.name}`);
}
console.log(`Sheet: ${comicsSheet.name}`);
const allRows = worksheetToArrays(comicsSheet, '');
const headers = allRows[0];

function col(name) {
  const i = headers.findIndex(h => String(h).trim() === name);
  if (i === -1) console.warn('Missing column:', name);
  return i;
}
// Optional column — returns -1 without warning (used for eBay columns, which
// only exist after brb_ebay_pricing.py has merged them into the xlsx).
function colOpt(name) {
  return headers.findIndex(h => String(h).trim() === name);
}
// Emit a numeric literal (or `null`) for the generated TS, from a "$12.50"-style
// cell. Keeps eBay_* fields as real numbers so the UI can .toFixed() / sort them.
function numLit(row, idx) {
  if (idx < 0) return 'null';
  const m = String(row[idx] ?? '').match(/-?\d+(?:\.\d+)?/);
  return m ? m[0] : 'null';
}

const C = {
  title:    col('Title'),
  issue:    col('Issue #'),
  pub:      col('Publisher'),
  year:     col('Year'),
  arc:      col('Arc / Story'),
  key:      col('Key Issue?'),
  keyWhy:   col('Key Issue — Why'),
  first:    col('1st Appearances'),
  writer:   col('Writer(s)'),
  artist:   col('Artist(s)'),
  signed:   col('Signed?'),
  signedBy: col('Signed By'),
  personal: col('Personalization'),
  cond:     col('Condition'),
  cgc:      col('CGC Worth It?'),
  nm:       col('Est. Raw Value (NM) $'),
  vf:       col('Est. Raw Value (VF) $'),
  wc:       col('Whatnot Category'),
  era:      col('Era'),
  uni:      col('Universe'),
  seller:   col('Seller Notes / Variants / Caveats'),
  pitch:    col('Whatnot Story Pitch'),
  content:  col('Content / Solicitation Notes'),
  platform: col('Platform Recommendation'),
  sales:    col('Recent Sales Data / Pricing Intel'),
  terrif:   col('Terrificon 2026 (Aug 7–9) — Relevant Creator Appearing'),
  coverA:   col('Cover Artist'),
  date:     col('Date Added'),
  imprint:  col('Imprint'),
  box:      col('Box #'),
  crossover:col('Crossover / Event'),
  bid:      col('Whatnot Starting Bid'),
  volume:   col('Volume'),
  entry:    col('#'),
  verifyDup: colOpt('⚠ Verify Duplicate'),
  coverPrice: colOpt('Cover Price'),   // real cover price captured at intake (optional)
  ebayTitle:  colOpt('eBay Title'),        // Dec 8: brb_ebay_titles.py - 80-char listing title (keys, slabs, signed)
  pubDate:    colOpt('Publication Date'), // GCD on-sale date (optional; filled by brb_pubdate_fill.py)
  onSale:     colOpt('On Sale Date'),     // Dec 12: exact on-sale DAY from Fandom (brb_onsale_fill.py) - weeks; cover month stays in Publication Date
  // Arc enrichment (brb_arc_extract.py) — new columns at the far right. Optional:
  // absent until the first arc run; Arc / Story itself is never touched.
  storyArc:   colOpt('Story Arc'),
  arcPart:    colOpt('Arc Part'),
  arcLen:     colOpt('Arc Length'),
  arcFinale:  colOpt('Finale Issue #'),
  xEvent:     colOpt('Crossover Event (Fandom)'),
  arcConf:    colOpt('Arc Confidence'),
  arcSrc:     colOpt('Arc Source'),
  // eBay pricing (optional — present only after brb_ebay_pricing.py merge)
  ebayMedian: colOpt('eBay Median Sold $'),
  ebayAvg:    colOpt('eBay Avg Sold $'),
  ebayLow:    colOpt('eBay Low $'),
  ebayHigh:   colOpt('eBay High $'),
  ebayCount:  colOpt('eBay Comp Count'),
};

// Arc fields are emitted ONLY when the row has a value, so 11k rows without arc data
// don't add ~1 MB of empty strings to data3.ts.
const ARC_KEYS = [['Story_Arc','storyArc'],['Arc_Part','arcPart'],['Arc_Length','arcLen'],
  ['Arc_Finale','arcFinale'],['Crossover_Event','xEvent'],['Arc_Confidence','arcConf'],['Arc_Source','arcSrc']];
function arcFields(row) {
  let out = '';
  for (const [field, key] of ARC_KEYS) {
    if (C[key] == null) continue;
    const v = s(row, C[key]);
    if (v) out += ` ${field}: \`${v}\`,`;
  }
  return out ? '\n   ' + out : '';
}
function s(row, idx) { return String(row[idx] ?? '').trim().replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$\{/g, '\\${'); }
function st(row, idx) { return s(row, idx).replace(/^\[REMOVED\]\s*/i, ''); }

// Extract parenthetical disambiguator from a title.
// Returns { cleanTitle, disambig } where:
//   - If parens contain only a 4-digit year → cleanTitle = original, disambig = ''
//   - Otherwise → cleanTitle = title without the parens, disambig = paren content
function parseTitle(raw) {
  const m = raw.match(/^(.*?)\s*\(([^)]+)\)\s*$/);
  if (!m) return { cleanTitle: raw, disambig: '' };
  const inner = m[2].trim();
  // Pure year: exactly 4 digits, or two 4-digit years like 2016-2019
  if (/^\d{4}(-\d{4})?$/.test(inner)) return { cleanTitle: raw, disambig: '' };
  return { cleanTitle: m[1].trim(), disambig: inner };
}

// Derive earliest Date_Added per box from comics data
const boxDateMap = {};
for (let r = 1; r < allRows.length; r++) {
  const row = allRows[r];
  const box  = String(row[C.box]  ?? '').trim();
  const date = String(row[C.date] ?? '').trim();
  if (!box || !date) continue;
  // Strip parenthetical import notes e.g. "(ALL_BOXES import)"
  const clean = date.replace(/\s*\(.*?\)\s*/g, '').trim();
  if (!clean) continue;
  if (!boxDateMap[box] || clean < boxDateMap[box]) boxDateMap[box] = clean;
}

// ── eBay overlay ──────────────────────────────────────────────────────────────
// Merge ebay_pricing_results.json (written by brb_ebay_pricing.py) ON TOP of the
// xlsx eBay columns at generate time. This is how fresh eBay prices reach the app
// WITHOUT writing the source xlsx (which stays the Mac-side source of truth).
function normIss(v) {
  const s = String(v ?? '').trim();
  const f = parseFloat(s);
  return (!isNaN(f) && f === Math.trunc(f) && /^\d+(\.0+)?$/.test(s)) ? String(Math.trunc(f)) : s;
}
const ebayJson = {};
if (existsSync('ebay_pricing_results.json')) {
  try {
    // Python's json.dump writes bare NaN (invalid JSON) for blank floats — JS
    // JSON.parse rejects it, so replace NaN with null before parsing.
    const raw = JSON.parse(readFileSync('ebay_pricing_results.json', 'utf8').replace(/\bNaN\b/g, 'null'));
    for (const [k, v] of Object.entries(raw)) {
      const p = k.split('|||');
      if (p.length !== 2) continue;
      ebayJson[`${p[0]}|||${normIss(p[1])}`] = v;
    }
    const priced = Object.values(ebayJson).filter(v => v && (v.avg != null || v.avg_price != null)).length;
    console.log(`eBay overlay: ${priced} priced entries from ebay_pricing_results.json`);
  } catch (e) { console.warn('eBay overlay skipped:', e.message); }
}
// Dec 6: the xlsx is the source of truth for eBay prices. brb_ebay_write.py writes only reviewed
// prices into it and HOLDS BACK big rises / 1-2 sale results - but the JSON still holds those, and
// letting it win showed Absolute Wonder Woman #10 at $700.86 from ONE sale. So: a row that already has
// an xlsx eBay median keeps ALL its xlsx eBay fields; the JSON only fills rows the xlsx never priced.
function ebField(eb, jkey, colIdx, row) {
  const xlsxPriced = C.ebayMedian != null && String(row[C.ebayMedian] ?? '').trim() !== '';
  const enough = eb && Number(eb.count || 0) >= 3;               // 1-2 sales are never shown unreviewed
  if (!xlsxPriced && enough && eb[jkey] != null && !isNaN(eb[jkey])) return String(eb[jkey]);
  return numLit(row, colIdx);
}

const comics = [];
for (let r = 1; r < allRows.length; r++) {
  const row = allRows[r];
  const title = String(row[C.title] ?? '').trim();
  if (!title) continue;
  // Dec 7: the JSON is keyed Title + Issue only, its comps searched with ONE copy's year - a copy whose Year is
  // 2+ off that is another volume (CLAUDE.md) and gets no overlay price.
  const eb0 = ebayJson[`${title}|||${normIss(String(row[C.issue] ?? ''))}`];
  const ebY = parseInt(String(eb0?.year ?? '').slice(0, 4), 10), rowY = parseInt(String(row[C.year] ?? '').slice(0, 4), 10);
  const eb = eb0 && (isNaN(ebY) || isNaN(rowY) || Math.abs(ebY - rowY) <= 1) ? eb0 : undefined;
  const rawTitle = st(row, C.title);
  const { cleanTitle, disambig } = parseTitle(rawTitle);
  const esc = v => v.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$\{/g, '\\${');
  comics.push(`  {
    Title: \`${esc(cleanTitle)}\`, Issue: \`${s(row,C.issue)}\`, Publisher: \`${s(row,C.pub)}\`,
    Disambig: \`${esc(disambig)}\`,
    Year: \`${s(row,C.year)}\`, Arc: \`${s(row,C.arc)}\`, Key: \`${s(row,C.key)}\`,
    Key_Reason: \`${s(row,C.keyWhy)}\`, First_App: \`${s(row,C.first)}\`,
    Writer: \`${s(row,C.writer)}\`, Artist: \`${s(row,C.artist)}\`,
    Signed: \`${s(row,C.signed)}\`, Signed_By: \`${s(row,C.signedBy)}\`,
    Personal: \`${s(row,C.personal)}\`, Condition: \`${s(row,C.cond)}\`,
    CGC_Worth: \`${s(row,C.cgc)}\`, Value_NM: \`${s(row,C.nm).replace(/^\s*\$\s*/,'')}\`, Value_VF: \`${s(row,C.vf).replace(/^\s*\$\s*/,'')}\`,
    Category: \`${s(row,C.wc)}\`, Era: \`${s(row,C.era)}\`, Universe: \`${s(row,C.uni)}\`,
    Seller_Notes: \`${s(row,C.seller)}\`, Story_Pitch: \`${s(row,C.pitch)}\`,
    Content: \`${s(row,C.content)}\`, Platform: \`${s(row,C.platform)}\`,
    Sales_Data: \`${s(row,C.sales)}\`, Terrificon: \`${s(row,C.terrif)}\`,
    Cover_Artist: \`${s(row,C.coverA)}\`, Date_Added: \`${s(row,C.date)}\`,
    Imprint: \`${s(row,C.imprint)}\`, Box: \`${s(row,C.box)}\`,
    Crossover: \`${s(row,C.crossover)}\`, Start_Bid: \`${s(row,C.bid)}\`,
    Volume: \`${s(row,C.volume)}\`, Entry: \`${s(row,C.entry)}\`,
    Cover_Price: \`${C.coverPrice != null ? s(row,C.coverPrice) : ''}\`,
    Pub_Date: \`${C.pubDate != null ? s(row,C.pubDate) : ''}\`,${C.ebayTitle != null && s(row,C.ebayTitle) ? ` eBay_Title: \`${s(row,C.ebayTitle)}\`,` : ''}${C.onSale >= 0 && s(row,C.onSale) ? ` On_Sale: \`${s(row,C.onSale)}\`,` : ''}${arcFields(row)}
    eBay_Avg: ${ebField(eb,'avg',C.ebayAvg,row)}, eBay_Low: ${ebField(eb,'low',C.ebayLow,row)}, eBay_High: ${ebField(eb,'high',C.ebayHigh,row)}, eBay_Count: ${ebField(eb,'count',C.ebayCount,row)}, eBay_Median: ${ebField(eb,'median',C.ebayMedian,row)},
  }`);
}

// ── BOX SUMMARY ──────────────────────────────────────────────────────────────
// New structure (row 1 = headers, row 2+ = data):
// col0=Box(Num)  col1=Comics  col2=Keys  col3=Sgnd  col4=Years
// col5=Label/Contents  col6=FirstBook  col7=LastBook  col8=Location  col9=Notes
const bsSheet = wb.getWorksheet('Box Summary');
if (!bsSheet) {
  console.warn('Warning: No "Box Summary" sheet found — box data will be derived from comics rows only.');
}
const bsRows  = bsSheet ? worksheetToArrays(bsSheet, '') : [[]];

// ── BOX LOCATIONS tab → photo-verified zone codes + which boxes really exist ──
// Added 2707: the "Box Locations" tab is the authority for confirmed-real boxes
// and their zone codes (BFA-3 etc.). Real physical boxes numbered >= 82 (95, 98,
// 99, 104) live only here — the >= 82 rule below would otherwise drop them, so
// the app showed only 65 boxes and no location codes.
const boxLocData = {};            // boxNum -> { code, zoneFull }
const realHighBoxes = new Set();  // confirmed-real box numbers >= 82
// Nov 28: the weekly-intake boxes (101 New DC, 102 New Marvel, 103 New Other - CLAUDE.md) and
// boxes 105 + 110 (Robert confirmed real, Nov 28) are real shelves, but the Box Locations tab
// doesn't list them, so their books (~460) were missing from every box page and box total.
for (const b of ['101', '102', '103', '105', '110']) realHighBoxes.add(b);
{
  const blSheet = wb.getWorksheet('Box Locations');
  if (blSheet) {
    const blRows = worksheetToArrays(blSheet, '');
    const lh = blRows[0].map(h => String(h).trim());
    const cB = lh.indexOf('Box #'), cCode = lh.indexOf('Location Code'), cZoneFull = lh.indexOf('Zone Full Name'), cStatus = lh.indexOf('Status');
    for (let r = 1; r < blRows.length; r++) {
      const raw = String(blRows[r][cB] ?? '').trim();
      const bn = raw.replace(/^0+/, '') || raw;
      if (!bn || !/^\d+$/.test(bn)) continue;
      const code = String(blRows[r][cCode] ?? '').trim();
      const zoneFull = String(blRows[r][cZoneFull] ?? '').trim();
      const status = String(blRows[r][cStatus] ?? '').trim().toLowerCase();
      boxLocData[bn] = { code, zoneFull, status };
      if (parseInt(bn, 10) >= 82 && (status.includes('confirmed') || status.includes('signed') || status.includes('slab'))) realHighBoxes.add(bn);
    }
    console.log(`Read ${Object.keys(boxLocData).length} box locations from Box Locations tab (${realHighBoxes.size} confirmed-real >=82)`);
  }
}
const locStr = (bn) => {
  const d = boxLocData[bn];
  return d ? `${d.zoneFull}${d.code ? ' — ' + d.code : ''}` : '';
};
const codeOf = (bn) => (boxLocData[bn]?.code || '');
// Box subtitle from the Box Locations "Status" (e.g. "Signed", "Slabbed").
const subtitleOf = (bn) => { const st = boxLocData[bn]?.status || ''; return st && !st.includes('confirmed') ? st.charAt(0).toUpperCase() + st.slice(1) : ''; };
// Physical-label aliases: data Box 98 lives in the box physically labeled "49".
const BOX_LABEL_ALIAS = { '98': '49' };
const labeledAsOf = (bn) => (BOX_LABEL_ALIAS[bn] || '');

const boxes = [];
const coveredBoxNums = new Set();
for (let r = 2; r < bsRows.length; r++) {
  const row = bsRows[r];
  const num = String(row[0] ?? '').trim();
  if (!num.startsWith('BOX')) continue;
  // Normalise box number for lookup: "BOX 01" → "1"
  const boxNum = num.replace(/^BOX\s*/i, '').replace(/^0+/, '') || '0';
  coveredBoxNums.add(boxNum);
  const dateAdded = boxDateMap[boxNum] || '';
  boxes.push(`  {
    Num: \`${num}\`, Comics: ${Number(row[1])||0}, Keys: ${Number(row[2])||0},
    Signed: ${Number(row[3])||0}, YearRange: \`${s(row,4)}\`,
    Label: \`${s(row,5)}\`, FirstBook: \`${s(row,6)}\`, LastBook: \`${s(row,7)}\`,
    Location: \`${locStr(boxNum) || s(row,8)}\`, Code: \`${codeOf(boxNum)}\`, Notes: \`${s(row,9)}\`, DateAdded: \`${dateAdded}\`,
  }`);
}

// Derive summaries from comics data for any boxes not in the Box Summary sheet
// (e.g. newly catalogued boxes not yet added to the summary tab)
const boxComicsMap = {};
for (let r = 1; r < allRows.length; r++) {
  const row = allRows[r];
  const title = String(row[C.title] ?? '').trim();
  if (!title) continue;
  const boxRaw = String(row[C.box] ?? '').trim();
  if (!boxRaw) continue;
  const boxNum = boxRaw.replace(/^0+/, '') || boxRaw;
  if (coveredBoxNums.has(boxNum)) continue;
  if (!boxComicsMap[boxNum]) boxComicsMap[boxNum] = [];
  boxComicsMap[boxNum].push(row);
}
// Sort derived boxes numerically and append them. Boxes 82-103 are CC / holding /
// bedroom-shelf boxes, not display boxes, so they stay out of the box map. Box 104
// (the DC Absolute box, built 2407) IS a real physical box — include it.
const derivedBoxNums = Object.keys(boxComicsMap).sort((a, b) => Number(a) - Number(b));
for (const boxNum of derivedBoxNums) {
  const boxInt = parseInt(boxNum, 10);
  // Boxes >= 82 are CC/holding by default, EXCEPT those the Box Locations tab
  // confirms as real physical boxes (95, 98, 99, 104 …).
  if (!isNaN(boxInt) && boxInt >= 82 && !realHighBoxes.has(boxNum)) continue;
  const rows = boxComicsMap[boxNum];
  const padded = boxNum.padStart(2, '0');
  const num = `BOX ${padded}`;
  const keyCount  = rows.filter(r => String(r[C.key] ?? '').toUpperCase() === 'YES').length;
  const signCount = rows.filter(r => String(r[C.signed] ?? '').toUpperCase() === 'YES').length;
  const years = rows.map(r => Number(s(r, C.year))).filter(y => y > 1900);
  const yearRange = years.length ? `${Math.min(...years)}-${Math.max(...years)}` : '';
  const firstRow = rows[0];
  const lastRow  = rows[rows.length - 1];
  const firstBook = `${s(firstRow, C.title)} ${s(firstRow, C.issue)}`.trim();
  const lastBook  = `${s(lastRow,  C.title)} ${s(lastRow,  C.issue)}`.trim();
  const dateAdded = boxDateMap[boxNum] || '';
  boxes.push(`  {
    Num: \`${num}\`, Comics: ${rows.length}, Keys: ${keyCount},
    Signed: ${signCount}, YearRange: \`${yearRange}\`,
    Label: \`${subtitleOf(boxNum)}\`, FirstBook: \`${firstBook.replace(/`/g,'\\`')}\`, LastBook: \`${lastBook.replace(/`/g,'\\`')}\`,
    Location: \`${locStr(boxNum)}\`, Code: \`${codeOf(boxNum)}\`, labeledAs: \`${labeledAsOf(boxNum)}\`, Notes: \`\`, DateAdded: \`${dateAdded}\`,
  }`);
  console.log(`  Derived BOX ${padded}: ${rows.length} comics, ${keyCount} keys`);
}

// ── CATALOG SHEETS ───────────────────────────────────────────────────────────
// Build a lookup map from the main inventory so catalog entries can be
// enriched with Year, Volume, Cover_Artist, etc. when missing from the sheet.
// Using exact Title+Issue from inventory ensures cover image cache keys match.

const mainLookupExact = new Map(); // title_lc|||issue_lc → inv obj
const mainLookupNorm  = new Map(); // title_lc|||issue_without_hash_lc → inv obj

for (let r = 1; r < allRows.length; r++) {
  const row = allRows[r];
  const title = String(row[C.title] ?? '').trim();
  if (!title) continue;
  const issue = String(row[C.issue] ?? '').trim();
  const inv = {
    Title:       title,
    Issue:       issue,
    Publisher:   String(row[C.pub]     ?? '').trim(),
    Year:        String(row[C.year]    ?? '').trim(),
    Volume:      String(row[C.volume]  ?? '').trim(),
    Cover_Artist: String(row[C.coverA] ?? '').trim(),
    Key:         String(row[C.key]     ?? '').trim(),
    Key_Reason:  String(row[C.keyWhy]  ?? '').trim(),
    Signed:      String(row[C.signed]  ?? '').trim(),
    Signed_By:   String(row[C.signedBy] ?? '').trim(),
    Era:         String(row[C.era]     ?? '').trim(),
    Writer:      String(row[C.writer]  ?? '').trim(),
    Value_NM:    String(row[C.nm]      ?? '').trim(),
    Start_Bid:   String(row[C.bid]     ?? '').trim(),
    Box:         String(row[C.box]     ?? '').trim(),
  };
  const tl = title.toLowerCase();
  const il = issue.toLowerCase();
  const keyExact = `${tl}|||${il}`;
  const keyNorm  = `${tl}|||${il.replace(/^#/, '')}`;
  if (!mainLookupExact.has(keyExact)) mainLookupExact.set(keyExact, inv);
  if (!mainLookupNorm.has(keyNorm))   mainLookupNorm.set(keyNorm, inv);
}

function findInInventory(title, issue) {
  const tl = title.toLowerCase().trim();
  const il = issue.toLowerCase().trim();
  return mainLookupExact.get(`${tl}|||${il}`)
      ?? mainLookupNorm.get(`${tl}|||${il.replace(/^#/, '')}`)
      ?? null;
}

// Escape for TypeScript template literals
function esc(str) {
  return String(str ?? '').trim()
    .replace(/\\/g, '\\\\')
    .replace(/`/g, '\\`')
    .replace(/\$\{/g, '\\${');
}

function catComicTS(c) {
  return `  {
    Title: \`${esc(c.Title)}\`, Issue: \`${esc(c.Issue)}\`, Publisher: \`${esc(c.Publisher)}\`,
    Year: \`${esc(c.Year)}\`, Volume: \`${esc(c.Volume)}\`, Cover_Artist: \`${esc(c.Cover_Artist)}\`,
    Key: \`${esc(c.Key)}\`, Key_Reason: \`${esc(c.Key_Reason)}\`,
    Signed: \`${esc(c.Signed)}\`, Signed_By: \`${esc(c.Signed_By)}\`,
    Era: \`${esc(c.Era)}\`, Writer: \`${esc(c.Writer)}\`,
    Value_NM: \`${esc(c.Value_NM)}\`, Start_Bid: \`${esc(c.Start_Bid)}\`, Box: \`${esc(c.Box)}\`,
    Notes: \`${esc(c.Notes)}\`, SortPile: \`${esc(c.SortPile)}\`,
    CoverNotes: \`${esc(c.CoverNotes)}\`, Flag: \`${esc(c.Flag)}\`,
  }`;
}

// Parse one catalog sheet, enriching missing fields from main inventory.
// Deduplicates within the sheet by Title+Issue (case-insensitive).
function parseCatalogSheet(sheetName) {
  const ws = wb.getWorksheet(sheetName);
  if (!ws) { console.warn(`  [warn] Sheet not found: ${sheetName}`); return []; }
  const rows = worksheetToArrays(ws);
  const headerIdx = rows.findIndex(r => r.some(c => String(c).trim() === 'Title'));
  if (headerIdx < 0) { console.warn(`  [warn] No header row in: ${sheetName}`); return []; }

  const hdrs = rows[headerIdx].map(h => String(h).trim());
  const fc   = name => hdrs.findIndex(h => h === name);

  const iTitle     = fc('Title');
  const iIssue     = fc('Issue');
  const iPub       = fc('Publisher');
  const iYear      = fc('Year');
  const iCoverA    = fc('Cover Artist');
  const iSigned    = fc('Signed?');
  const iSignedBy  = fc('Signed By');
  const iKey       = fc('Key?');
  const iNotes     = fc('Notes');
  const iPile      = fc('Sort Pile') >= 0 ? fc('Sort Pile') : fc('Pile');
  const iCoverNote = fc('Cover Notes');
  const iFlag      = fc('⭐ Flag');

  const result = [];
  const seen = new Set();

  for (let i = headerIdx + 1; i < rows.length; i++) {
    const row = rows[i];
    const title = String(row[iTitle] ?? '').trim();
    if (!title || title.toLowerCase() === 'title') continue;
    const issue = String(row[iIssue] ?? '').trim();

    // Within-sheet dedup by title+issue
    const dedupKey = `${title.toLowerCase()}|||${issue.toLowerCase()}`;
    if (seen.has(dedupKey)) {
      console.log(`  [dedup removed] ${sheetName}: "${title}" ${issue}`);
      continue;
    }
    seen.add(dedupKey);

    const catPub       = iPub      >= 0 ? String(row[iPub]      ?? '').trim() : '';
    const catYear      = iYear     >= 0 ? String(row[iYear]     ?? '').trim() : '';
    const catCoverA    = iCoverA   >= 0 ? String(row[iCoverA]   ?? '').trim() : '';
    const catSigned    = iSigned   >= 0 ? String(row[iSigned]   ?? '').trim() : '';
    const catSignedBy  = iSignedBy >= 0 ? String(row[iSignedBy] ?? '').trim() : '';
    const catKey       = iKey      >= 0 ? String(row[iKey]      ?? '').trim() : '';
    const catNotes     = iNotes    >= 0 ? String(row[iNotes]    ?? '').trim() : '';
    const catPile      = iPile     >= 0 ? String(row[iPile]     ?? '').trim() : '';
    const catCoverNote = iCoverNote >= 0 ? String(row[iCoverNote] ?? '').trim() : '';
    const catFlag      = iFlag     >= 0 ? String(row[iFlag]     ?? '').trim() : '';

    // Look up in main inventory — only fills fields that are blank in the catalog
    const inv = findInInventory(title, issue);

    result.push({
      // Prefer exact Title/Issue from inventory so cover image cache keys align
      Title:        inv ? inv.Title        : title,
      Issue:        inv ? inv.Issue        : issue,
      Publisher:    catPub     || (inv ? inv.Publisher    : ''),
      Year:         catYear    || (inv ? inv.Year         : ''),
      Volume:       inv ? inv.Volume       : '',
      Cover_Artist: catCoverA  || (inv ? inv.Cover_Artist : ''),
      Key:          catKey     || (inv ? inv.Key          : ''),
      Key_Reason:   inv ? inv.Key_Reason   : '',
      Signed:       catSigned  || (inv ? inv.Signed       : ''),
      Signed_By:    catSignedBy || (inv ? inv.Signed_By   : ''),
      Era:          inv ? inv.Era          : '',
      Writer:       inv ? inv.Writer       : '',
      Value_NM:     inv ? inv.Value_NM     : '',
      Start_Bid:    inv ? inv.Start_Bid    : '',
      Box:          inv ? inv.Box          : '',
      Notes:        catNotes,
      SortPile:     catPile,
      CoverNotes:   catCoverNote,
      Flag:         catFlag,
    });
  }

  console.log(`  ${sheetName}: ${result.length} comics`);
  return result;
}

// ── CC BOXES (derived numeric boxes ≥ 82 — not present in Box Summary) ──────
// Boxes 82+ are not in the Box Summary sheet; they appear only as derived boxes.
// "Unlabeled" in this context means not catalogued in the summary yet.
const ccBoxNums = new Set(
  derivedBoxNums.filter(n => {
    const num = parseInt(n, 10);
    return !isNaN(num) && num >= 82;
  })
);
console.log(`CC Box numbers: ${[...ccBoxNums].join(', ')}`);

// catalogExcludeKey normalises a title+issue pair the same way the catalog
// sheets do, so CC Boxes can skip comics already in the 3 catalog tabs.
function catalogExcludeKey(title, issue) {
  return `${title.toLowerCase()}|||${String(issue).replace(/^#/, '').toLowerCase()}`;
}

function getCCBoxComics(excludeKeys) {
  const result = [];
  for (let r = 1; r < allRows.length; r++) {
    const row = allRows[r];
    const title = String(row[C.title] ?? '').trim();
    if (!title) continue;
    const boxRaw = String(row[C.box] ?? '').trim();
    const boxNorm = boxRaw.replace(/^0+/, '') || boxRaw;
    if (!ccBoxNums.has(boxNorm) && !ccBoxNums.has(boxRaw)) continue;
    const issue = String(row[C.issue] ?? '').trim();
    if (excludeKeys.has(catalogExcludeKey(title, issue))) continue;
    result.push({
      Title:        title,
      Issue:        issue,
      Publisher:    String(row[C.pub]     ?? '').trim(),
      Year:         String(row[C.year]    ?? '').trim(),
      Volume:       String(row[C.volume]  ?? '').trim(),
      Cover_Artist: String(row[C.coverA]  ?? '').trim(),
      Key:          String(row[C.key]     ?? '').trim(),
      Key_Reason:   String(row[C.keyWhy]  ?? '').trim(),
      Signed:       String(row[C.signed]  ?? '').trim(),
      Signed_By:    String(row[C.signedBy] ?? '').trim(),
      Era:          String(row[C.era]     ?? '').trim(),
      Writer:       String(row[C.writer]  ?? '').trim(),
      Value_NM:     String(row[C.nm]      ?? '').trim(),
      Start_Bid:    String(row[C.bid]     ?? '').trim(),
      Box:          boxRaw,
      Notes:        '',
      SortPile:     '',
      CoverNotes:   '',
      Flag:         '',
    });
  }
  console.log(`  CC Boxes: ${result.length} comics`);
  return result;
}

// Parse all 4 catalog sources
console.log('Parsing catalog sheets...');
const catPulled  = parseCatalogSheet('Pulled Covers Catalog');
const catBox2    = parseCatalogSheet('Cover Box 2 Catalog');
const catBox3    = parseCatalogSheet('Cover Box 3 Catalog');

// Build exclusion set from the 3 catalog sheets so CC Boxes doesn't repeat them
const catalogExcludeKeys = new Set(
  [...catPulled, ...catBox2, ...catBox3].map(c => catalogExcludeKey(c.Title, c.Issue))
);
console.log(`  Excluding ${catalogExcludeKeys.size} catalog-sheet keys from CC Boxes`);
const catCCBoxes = getCCBoxComics(catalogExcludeKeys);

// Derived Cover-Art catalogs straight from the main inventory (Roberto's request):
// every Signed book, every Key book, and every book in the CC1-CC6 cool-covers
// display boxes. Mapped into the CatalogComic shape the Cover Art page renders.
function invRowToCatalog(row) {
  const raw = (i) => String(row[i] ?? '').trim();
  return {
    Title: raw(C.title), Issue: raw(C.issue), Publisher: raw(C.pub), Year: raw(C.year),
    Volume: raw(C.volume), Cover_Artist: raw(C.coverA), Key: raw(C.key), Key_Reason: raw(C.keyWhy),
    Signed: raw(C.signed), Signed_By: raw(C.signedBy), Era: raw(C.era), Writer: raw(C.writer),
    Value_NM: raw(C.nm), Start_Bid: raw(C.bid), Box: raw(C.box),
    Notes: '', SortPile: '', CoverNotes: '', Flag: '',
  };
}
const invRows = allRows.slice(1);
const catSigned = invRows.filter(r => String(r[C.signed] ?? '').trim().toUpperCase() === 'YES').map(invRowToCatalog);
const catKeys   = invRows.filter(r => String(r[C.key]    ?? '').trim().toUpperCase() === 'YES').map(invRowToCatalog);
const catCC     = invRows.filter(r => /^CC\d+$/.test(String(r[C.box] ?? '').trim())).map(invRowToCatalog);

const srcName = xlsxFiles[0].f;
const generatedAt = new Date().toISOString().slice(0, 10);
const ts = `// AUTO-GENERATED — DO NOT EDIT MANUALLY
// Source: ${srcName}  |  Generated: ${generatedAt}

export interface Comic {
  Title: string; Disambig: string; Issue: string; Publisher: string; Year: string; Arc: string;
  Key: string; Key_Reason: string; First_App: string; Writer: string; Artist: string;
  Signed: string; Signed_By: string; Personal: string; Condition: string;
  CGC_Worth: string; Value_NM: string; Value_VF: string; Category: string;
  Era: string; Universe: string; Seller_Notes: string; Story_Pitch: string;
  Content: string; Platform: string; Sales_Data: string; Terrificon: string;
  Cover_Artist: string; Date_Added: string; Imprint: string; Box: string;
  Crossover: string; Start_Bid: string; Volume: string; Entry: string;
  Cover_Price?: string;
  Pub_Date?: string;
  On_Sale?: string;   // Dec 12: exact on-sale day (YYYY-MM-DD) - Publication Date keeps the cover month
  eBay_Title?: string;
  Story_Arc?: string; Arc_Part?: string; Arc_Length?: string; Arc_Finale?: string;
  Crossover_Event?: string; Arc_Confidence?: string; Arc_Source?: string;
  eBay_Avg?: number | null; eBay_Low?: number | null; eBay_High?: number | null;
  eBay_Count?: number | null; eBay_Median?: number | null; eBay_Phase?: string;
}

export interface BoxSummary {
  Num: string; Comics: number; Keys: number; Signed: number; YearRange: string;
  Label: string; FirstBook: string; LastBook: string; Location: string;
  Code?: string; labeledAs?: string; Notes: string; DateAdded: string;
}

// Comics pulled from catalog sheets (Pulled Covers, Cover Box 2/3, CC Boxes).
// These are display/sorting copies — NOT counted in the main inventory.
// Missing fields are filled from the main Comics Inventory where possible.
export interface CatalogComic {
  Title: string; Issue: string; Publisher: string; Year: string; Volume: string;
  Cover_Artist: string; Key: string; Key_Reason: string;
  Signed: string; Signed_By: string; Era: string; Writer: string;
  Value_NM: string; Start_Bid: string; Box: string;
  Notes: string; SortPile: string; CoverNotes: string; Flag: string;
}

export const DATA3: {
  comics: Comic[];
  boxes: BoxSummary[];
  generatedAt: string;
  catalogs: {
    pulled:  CatalogComic[];
    box2:    CatalogComic[];
    box3:    CatalogComic[];
    ccBoxes: CatalogComic[];
    signed:  CatalogComic[];
    keys:    CatalogComic[];
    cc:      CatalogComic[];
  };
} = {
  generatedAt: "${generatedAt}",
  // @ts-ignore TS2590: 15k literals with 17 optional-key shapes exceed union limit
  comics: [
${comics.join(',\n')}
  ],
  boxes: [
${boxes.join(',\n')}
  ],
  catalogs: {
    pulled: [
${catPulled.map(catComicTS).join(',\n')}
    ],
    box2: [
${catBox2.map(catComicTS).join(',\n')}
    ],
    box3: [
${catBox3.map(catComicTS).join(',\n')}
    ],
    ccBoxes: [
${catCCBoxes.map(catComicTS).join(',\n')}
    ],
    signed: [
${catSigned.map(catComicTS).join(',\n')}
    ],
    keys: [
${catKeys.map(catComicTS).join(',\n')}
    ],
    cc: [
${catCC.map(catComicTS).join(',\n')}
    ],
  },
};
`;

writeFileSync('artifacts/comics-inventory/src/data/data3.ts', ts);
console.log(`Written: ${comics.length} comics, ${boxes.length} boxes`);
console.log(`Catalogs: pulled=${catPulled.length}, box2=${catBox2.length}, box3=${catBox3.length}, ccBoxes=${catCCBoxes.length}`);
console.log(`Cover-Art catalogs: signed=${catSigned.length}, keys=${catKeys.length}, cc(CC1-6)=${catCC.length}`);

// Copy covers.json to public folder so the static build can serve it
if (existsSync('covers.json')) {
  // Dec 13: Fandom ".../revision/latest?cb=" image links don't load on the live site (bare ones do) - any script can
  // save that form, so the published copy is always normalised to the bare address.
  const covRaw = JSON.parse(readFileSync('covers.json', 'utf8'));
  let bare = 0;
  for (const v of Object.values(covRaw)) {
    if (v && typeof v === 'object') for (const f of ['url', 'large']) {
      if (typeof v[f] === 'string' && v[f].includes('static.wikia.nocookie.net') && v[f].includes('/revision/')) { v[f] = v[f].split('/revision/')[0]; bare++; }
    }
  }
  writeFileSync('artifacts/comics-inventory/public/covers.json', JSON.stringify(covRaw));
  console.log(`Copied covers.json → public/covers.json${bare ? ` (${bare} Fandom links made bare)` : ''}`);
}

// ── Fresh validation report ────────────────────────────────────────────────
// Replaces the stale, hand-pasted "🛡 Validation Report" xlsx tab: this is
// regenerated from the SAME rows on every reingest, so it can never describe a
// file that no longer exists. Written as JSON the app (or a human) can read.
{
  const blank = v => v == null || String(v).trim() === '';
  const val   = (r, i) => (i >= 0 ? String(r[i] ?? '').trim() : '');
  const fillRate = i => i < 0 ? null
    : +(100 * invRows.filter(r => !blank(r[i])).length / invRows.length).toFixed(1);

  // Same-box duplicate candidates: Title+Issue+Year+Box, matching brb_validate
  // Check 6 — exclude rows already flagged ⚠ Verify Duplicate (reviewed
  // multi-copies) AND status boxes (CGC/pressing/UNKNOWN), which are transient
  // holding locations, not real shelf positions. Without the status-box skip
  // this over-reports (e.g. two books both "AT CGC" look like a same-box dup).
  const STATUS_BOX = new Set([
    'AT CGC', 'AT MAGIC PRESSING → CGC', 'AT CGC — Roy Thomas SS',
    'AT CGC — Terrificon 2026', 'UNKNOWN — needs physical reassignment',
  ]);
  const seen = new Map();
  for (const r of invRows) {
    if (C.verifyDup >= 0 && !blank(r[C.verifyDup])) continue;
    if (STATUS_BOX.has(val(r, C.box))) continue;
    if (/^CC\d+$/i.test(val(r, C.box))) continue;   // CC boxes are NEVER duplicates (CLAUDE.md; matches brb_validate)
    const k = [val(r,C.title).toLowerCase(), val(r,C.issue), val(r,C.year), val(r,C.box)].join('|');
    seen.set(k, (seen.get(k) || 0) + 1);
  }
  const dupGroups = [...seen.values()].filter(n => n > 1);

  const report = {
    generatedAt: new Date().toISOString(),
    source: srcName,
    rowCount: invRows.length,
    blanks: {
      title: invRows.filter(r => blank(r[C.title])).length,
      box:   invRows.filter(r => blank(r[C.box])).length,
      issue: invRows.filter(r => blank(r[C.issue])).length,
    },
    sameBoxDuplicateGroups: dupGroups.length,
    sameBoxDuplicateExcessRows: dupGroups.reduce((a, n) => a + (n - 1), 0),
    fillRate: {
      writer: fillRate(C.writer), artist: fillRate(C.artist),
      coverArtist: fillRate(C.coverA), condition: fillRate(C.cond),
      value: fillRate(C.nm), volume: fillRate(C.volume), year: fillRate(C.year),
    },
  };
  const out = JSON.stringify(report, null, 2);
  writeFileSync('validation-report.json', out);
  writeFileSync('artifacts/comics-inventory/public/validation-report.json', out);
  console.log(`Validation report: ${report.rowCount} rows, ${report.sameBoxDuplicateGroups} same-box dup groups → validation-report.json`);
}
