#!/bin/sh
set -eu
cd /work
printf "VHQ_FRONTEND_F_START react-tsc-render-v1\n"
cp -R /fixture/. /work/
ln -s /opt/react/node_modules ./node_modules
cp /candidate/StatusBadge.tsx ./StatusBadge.tsx
if ! /opt/react/node_modules/.bin/tsc --esModuleInterop --strict --noEmitOnError --skipLibCheck --jsx react-jsx --module commonjs --lib ES2022,DOM --target ES2022 --outDir dist StatusBadge.tsx > /work/compile.log 2>&1; then
  grep -o "TS[0-9][0-9][0-9][0-9]" /work/compile.log | sort -u | head -8 | sed "s/^/VHQ_FRONTEND_DIAG /"
  exit 1
fi
if ! node --test --test-reporter=tap verify.cjs > /work/react.tap; then
  sed -n "s/^not ok \([1-4]\) -.*/VHQ_FRONTEND_DIAG CASE-\1/p" /work/react.tap
  exit 1
fi
grep -qx '# tests 4' /work/react.tap
grep -qx '# pass 4' /work/react.tap
grep -qx '# fail 0' /work/react.tap
grep -qx '# skipped 0' /work/react.tap
printf '\nVHQ_FRONTEND_F_PASS react-tsc-render-v1 4\n'
