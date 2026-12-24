#!/bin/sh
set -u
CANDIDATE="$(cd "$(dirname "$0")/.." && pwd)"
WORK="${1:-$(mktemp -d)}"
export PYTHONDONTWRITEBYTECODE=1
run() { echo "\$ $*"; "$@"; status=$?; echo "[exit $status]"; return 0; }
cat > "$WORK/request-a.json" << 'JSON'
{"schema":"semantic-compilation.math-request/1","specification_id":"benchmark-a","source_id":"maintainer-benchmark-a","cells":{"TP":90,"FN":10,"TN":180,"FP":20},"metrics":["SENSITIVITY","SPECIFICITY","PPV","NPV","ACCURACY"],"decimal_policy":{"rounding":"HALF_EVEN","places":2,"unit":"PERCENT"}}
JSON
cd "$CANDIDATE/p01"
run python3 -B -m semantic_math_compile --request "$WORK/request-a.json" --out-dir "$WORK/a"
cd "$CANDIDATE/p02"
run python3 -B -m exact_math_execution execute --spec "$WORK/a/spec.json" --out "$WORK/a/report.json"
cd "$CANDIDATE/p03"
run python3 -B -m independent_math_verifier verify --source "$WORK/a/source-record.json" --spec "$WORK/a/spec.json" --report "$WORK/a/report.json" --out "$WORK/a/record.json"
python3 -B -c "import json,sys;r=json.load(open(sys.argv[1]));print('states:',[s['state'] for s in r['result_states']])" "$WORK/a/record.json"
python3 -B -c "
import json,sys
r=json.load(open(sys.argv[1]))
r['results'][0]['value']={'numerator':10,'denominator':10}
json.dump(r,open(sys.argv[2],'w'))" "$WORK/a/report.json" "$WORK/a/report-tampered.json"
run python3 -B -m independent_math_verifier verify --source "$WORK/a/source-record.json" --spec "$WORK/a/spec.json" --report "$WORK/a/report-tampered.json" --out "$WORK/a/record-tampered.json"
python3 -B -c "
import json
claims={'schema':'semantic-compilation.math-claims/1','claims':[{'metric':m,'decimal':d,'places':2,'unit':'PERCENT','rounding':'HALF_EVEN'} for m,d in [('SENSITIVITY','90.00'),('SPECIFICITY','90.00'),('PPV','90.00'),('NPV','90.00'),('ACCURACY','90.00')]]}
json.dump(claims,open('$WORK/a/claims-observed-a.json','w'))"
run python3 -B -m independent_math_verifier verify-claims --source "$WORK/a/source-record.json" --claims "$WORK/a/claims-observed-a.json" --out "$WORK/a/claim-record.json"
cd "$CANDIDATE/p01" && run python3 -B -m semantic_math_compile --request "$WORK/request-a.json" --out-dir "$WORK/a-again"
cmp -s "$WORK/a/spec.json" "$WORK/a-again/spec.json" && echo "spec replay: byte-identical"
cat > "$WORK/request-bad.json" << 'JSON'
{"schema":"semantic-compilation.math-request/1","specification_id":"benchmark-a","source_id":"maintainer-benchmark-a","cells":{"TP":90,"FN":10,"TN":180,"FP":20},"metrics":["PPV"],"operand_declarations":[{"metric":"PPV","numerator":"TRUE_POSITIVE","denominator":"ACTUAL_POSITIVE"}]}
JSON
cd "$CANDIDATE/p01"
run python3 -B -m semantic_math_compile --request "$WORK/request-bad.json" --out-dir "$WORK/bad"
