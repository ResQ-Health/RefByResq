#!/usr/bin/env bash
# Browser checks for RefByResQ. Run from the project folder: bash e2e/run.sh [suite ...]
# Needs Python 3 with Playwright (pip install playwright && python -m playwright install chromium).
# 4173: the preview build (example data, every feature on). 4180: the live simulation (only today's endpoints answer).
set -u
cd "$(dirname "$0")/.."
mkdir -p e2e/out/crawl
SUITES=${*:-"auth7 flows edge edge3 p3 p4 p5 p6 p6b p7b p9 p10 rf2 crawl axe simref"}
npx vite build --mode mock --outDir /tmp/rbr-mock >/dev/null || exit 1
VITE_SIM_LIVE=1 npx vite build --mode mock --outDir /tmp/rbr-sim >/dev/null || exit 1
npx vite preview --mode mock --outDir /tmp/rbr-mock --port 4173 --strictPort --bypass-lock >/dev/null 2>&1 & P1=$!
npx vite preview --mode mock --outDir /tmp/rbr-sim --port 4180 --strictPort --bypass-lock >/dev/null 2>&1 & P2=$!
trap 'kill $P1 $P2 2>/dev/null' EXIT
sleep 3
fail=0
for s in $SUITES; do
  printf '%-8s ' "$s"
  python3 "e2e/$s.py" > "e2e/out/$s.log" 2>&1; code=$?
  log="e2e/out/$s.log"
  # Suites print PASS/FAIL lines; older ones print "<tag> errors: [...]" or "...: True/False"; axe lists "- rule" lines.
  bad=$(grep -cE '^FAIL|Traceback|: False$|errors?: \[.+\]|^\S+ \[.+\]$|^- [a-z-]+ \(' "$log")
  if [ $code -ne 0 ] || [ "$bad" -gt 0 ]; then echo "FAIL  see $log"; fail=1
  else echo "ok    $(grep -c '^PASS' "$log") checks passed; screenshots in e2e/out"; fi
done
exit $fail
