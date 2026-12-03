#!/bin/sh
set -eu
cd /work
printf "VHQ_FRONTEND_F_START flutter-analyze-widgets-v1\n"
cp -R /fixture/. /work/
mkdir -p lib test
cp /candidate/status_badge.dart lib/status_badge.dart
cp verify_test.dart test/verify_test.dart
rm verify_test.dart
flutter pub get --offline
flutter analyze --no-pub
flutter test --no-pub --reporter json > /work/flutter.jsonl
python3 - <<'PY'
import json
r=[json.loads(line) for line in open('/work/flutter.jsonl') if line.strip()]
done=[d for d in r if d.get('type')=='testDone' and not d.get('hidden')]
assert len(done)==4 and all(x['result']=='success' and not x.get('skipped') for x in done)
assert r[-1]['type']=='done' and r[-1]['success'] is True
PY
printf '\nVHQ_FRONTEND_F_PASS flutter-analyze-widgets-v1 4\n'
