# A06 batch 1 execution log

Every entry below was produced by the command shown, in the sandbox described. Nothing here is native macOS ARM64 qualification.

Environment: Python 3.12.3, Linux x86_64, network disabled, no Git, no native hardware.

## 1. Full candidate suite
```
$ python3 -B -m unittest discover -s tests -p "test_*.py" -v
Ran 54 tests in 0.568s

OK
```

## 2. Per-module counts
```
test_p01_typed_compilation           Ran 16 tests in 0.007s OK 
test_p02_exact_execution             Ran 14 tests in 0.304s OK 
test_p03_independent_verification    Ran 17 tests in 0.102s OK 
test_contracts_and_independence      Ran 7 tests in 0.123s OK 
```

## 3. Existing reference oracle, unmodified, run in the supplied root layout
```
$ (cd /home/claude/work/repo && python3 -B -m unittest test_reference_oracle -v)
Ran 22 tests in 0.197s

OK
```

## 4. Oracle file provenance against the supplied archive
```
identical  reference_oracle.py  f1c96139e0cd6261dd1d441650a33e46da382f502fe9a3b4cd3930c4ad6ed373
identical  test_reference_oracle.py  2012b6a146c936815e3d574030a5febc31ed57f912894a6b11d0cb5596b71730
identical  formal-semantics.md  e2aca7dc13b1b5aed04cef96dd3a67c47b6fd3185a86115f1b177d37835e66a8
```

## 5. End-to-end command-line pipeline (evidence/run_cli_integration.sh)
```
$ python3 -B -m semantic_math_compile --request <work>/request-a.json --out-dir <work>/a
{"spec_digest":"dca69ecee272987c1de38158d0dc737b0b20645a2576e5e64ab9b17e79bffe89","status":"accepted"}
[exit 0]
$ python3 -B -m exact_math_execution execute --spec <work>/a/spec.json --out <work>/a/report.json
{"report_digest":"d79369a3f6bc9ae8d34ab31987dc305413677417fce572bd060e575e32226499","status":"executed"}
[exit 0]
$ python3 -B -m independent_math_verifier verify --source <work>/a/source-record.json --spec <work>/a/spec.json --report <work>/a/report.json --out <work>/a/record.json
{"decision":"AUTHORIZED","failures":0,"status":"verified"}
[exit 0]
states: ['VERIFIED_EXACT', 'VERIFIED_EXACT', 'VERIFIED_EXACT', 'VERIFIED_EXACT', 'VERIFIED_EXACT']
$ python3 -B -m independent_math_verifier verify --source <work>/a/source-record.json --spec <work>/a/spec.json --report <work>/a/report-tampered.json --out <work>/a/record-tampered.json
{"decision":"BLOCKED","failures":1,"status":"verified"}
[exit 3]
$ python3 -B -m independent_math_verifier verify-claims --source <work>/a/source-record.json --claims <work>/a/claims-observed-a.json --out <work>/a/claim-record.json
{"decision":"BLOCKED","failures":3,"status":"verified"}
[exit 3]
$ python3 -B -m semantic_math_compile --request <work>/request-a.json --out-dir <work>/a-again
{"spec_digest":"dca69ecee272987c1de38158d0dc737b0b20645a2576e5e64ab9b17e79bffe89","status":"accepted"}
[exit 0]
spec replay: byte-identical
$ python3 -B -m semantic_math_compile --request <work>/request-bad.json --out-dir <work>/bad
{"code":"DENOMINATOR_SUBSTITUTION","detail":"PPV","status":"rejected"}
[exit 2]
```

## 6. Measured latency and memory (evidence/measure_a06.py, 2000 iterations for the benchmarks, 500 for the maximal-count case)
```
benchmark-a AUTHORIZED {'compile': (622.6, 666.9), 'execute': (646.4, 697.1), 'verify': (2179.8, 2315.3)}
benchmark-b AUTHORIZED {'compile': (621.1, 667.9), 'execute': (643.0, 696.4), 'verify': (2166.8, 2311.0)}
maximum-admissible-counts AUTHORIZED {'compile': (625.1, 679.4), 'execute': (647.9, 696.4), 'verify': (2188.1, 2342.7)}
peak_resident_set_kib 18408
```

## 7. Substitution hypothesis for the observed benchmark values
```
A PPV with AP denominator: 9/10 (observed 90%)
A NPV with AN denominator: 9/10 (observed 90%)
B ratios equal to 5/6: none
```

## 8. Static analysis
```
pyflakes not installed; static lint NOT RUN (G-54)
```

## 9. Artefact hygiene
```
bytecode caches present: 0
```
