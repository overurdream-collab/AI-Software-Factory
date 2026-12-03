#!/bin/sh
set -eu
cd /work
printf "VHQ_FRONTEND_F_START react-tsc-render-v1\n"
cp -R /fixture/. /work/
ln -s /opt/react/node_modules ./node_modules
cp /candidate/StatusBadge.tsx ./StatusBadge.tsx
/opt/react/node_modules/.bin/tsc --strict --noEmitOnError --skipLibCheck --jsx react-jsx --module commonjs --lib ES2022,DOM --target ES2022 --outDir dist StatusBadge.tsx
node --test --test-reporter=tap verify.cjs > /work/react.tap
grep -qx '# tests 4' /work/react.tap
grep -qx '# pass 4' /work/react.tap
grep -qx '# fail 0' /work/react.tap
grep -qx '# skipped 0' /work/react.tap
printf '\nVHQ_FRONTEND_F_PASS react-tsc-render-v1 4\n'
