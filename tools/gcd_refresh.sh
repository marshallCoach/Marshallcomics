#!/bin/bash
# Dec 16 - refresh the local GCD (gcd_local.sqlite was built from the 2026-07-15 dump: 5 months stale, and only for
# titles you owned in July - every series started since is missing, hence "No GCD series match: 768").
# 1. You download the newest dump: comics.org -> Download (free login) -> "MySQL" dump (.zip) into ~/Downloads.
# 2. This script: unzips it, BACKS UP the old db, rebuilds it for today's titles, adds credits, then a REPORT-ONLY
#    credits pass so you see the numbers before anything touches the sheet (engineering rule 2).
cd "$(dirname "$0")/.." || exit 1
Z=$(ls -t ~/Downloads/*.zip 2>/dev/null | xargs -I{} sh -c 'unzip -l "{}" 2>/dev/null | grep -q "\.sql$" && echo "{}"' | head -1)
SQL=$(ls -t ~/Downloads/*.sql 2>/dev/null | head -1)
if [ -z "$SQL" ] && [ -n "$Z" ]; then echo "unzipping $Z ..."; unzip -o -d ~/Downloads "$Z" '*.sql' && SQL=$(ls -t ~/Downloads/*.sql | head -1); fi
[ -z "$SQL" ] && { echo "!! no GCD dump (.sql or .zip with a .sql) in ~/Downloads - download it from comics.org first"; exit 1; }
echo "dump: $SQL"
[ -f gcd_local.sqlite ] && cp gcd_local.sqlite "gcd_local_backup_$(date +%m%d).sqlite" && echo "old db backed up"
python3 gcd_build_local_db.py "$SQL" && python3 gcd_add_credits.py "$SQL" || { echo "!! rebuild failed - restoring the backup"; cp "gcd_local_backup_$(date +%m%d).sqlite" gcd_local.sqlite; exit 1; }
echo; echo "=== REPORT ONLY - what the fresh GCD would fill (nothing written)"
python3 brb_credits_gcd.py --dry-run --no-conflicts | tail -25
python3 brb_gcd_notfound.py | tail -4
echo; echo "GCD refreshed. Paste this output to Claude; the next brb_all run uses the new db."
