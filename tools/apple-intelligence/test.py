#!/usr/bin/env python3
"""Native baseline qualification; not an AQC-assisted inference test."""
import datetime
import json
import math
import pathlib
import platform
import re
import subprocess
import tempfile
import time

ROOT = pathlib.Path(__file__).resolve().parents[2]
def run(args, timeout):
    start = time.monotonic()
    try:
        p = subprocess.run(args, cwd=ROOT, capture_output=True, text=True, timeout=timeout)
        return dict(command=args, exit_code=p.returncode, stdout=p.stdout,
                    stderr=p.stderr, seconds=time.monotonic()-start)
    except (OSError, subprocess.TimeoutExpired) as e:
        return dict(command=args, exit_code=None, error=str(e), seconds=time.monotonic()-start)

def prime(n):
    return n >= 2 and all(n % d for d in range(2, math.isqrt(n)+1))

def main():
    n = 104729
    label = "PRIME" if prime(n) else "COMPOSITE"
    cases = [
        ("direct", f"Is {n} prime? Return only PRIME or COMPOSITE.", label),
        ("remainder", f"Calculate {n} modulo 17. Return only the integer remainder.", str(n%17)),
        ("integer_sqrt", f"Calculate the integer square root (floor) of {n}. Return only the integer.", str(math.isqrt(n))),
        ("constrained", f"Determine whether {n} is prime. Check divisibility through its integer square root. Do not assert divisibility without verifying the remainder. Return only PRIME, COMPOSITE, or UNVERIFIED.", label),
    ]
    report = dict(timestamp=datetime.datetime.now(datetime.timezone.utc).isoformat(),
                  revision=run(["git","rev-parse","HEAD"],10)["stdout"].strip(),
                  platform=platform.platform(), aqc_baseline=run(["./aqc","verify"],1800),
                  cases=[], aqc_assisted=False)
    with tempfile.TemporaryDirectory() as tmp:
        binary = str(pathlib.Path(tmp)/"probe")
        report["compile"] = run(["swiftc","-parse-as-library","-target","arm64-apple-macos26.0","-O","tools/apple-intelligence/probe.swift","-o",binary],120)
        if report["compile"]["exit_code"] == 0:
            for name,prompt,expected in cases:
                result = run([binary,prompt],180)
                match = re.search(r"^Response:\n(.*?)\nElapsed:",result.get("stdout",""),re.M|re.S)
                actual = match.group(1).strip() if match else None
                status = ("ERROR" if result["exit_code"] != 0 or actual is None else
                          "UNVERIFIED" if actual == "UNVERIFIED" else
                          "PASS" if actual == expected else "FAIL")
                report["cases"].append(dict(name=name,prompt=prompt,expected=expected,actual=actual,status=status,execution=result))
                print(name,status,flush=True)
    report["passed"] = (report["aqc_baseline"]["exit_code"] == 0 and
                        len(report["cases"]) == len(cases) and
                        all(c["status"] == "PASS" for c in report["cases"]))
    path = ROOT/"evidence"/"apple-intelligence"/"baseline.json"
    path.parent.mkdir(parents=True,exist_ok=True)
    path.write_text(json.dumps(report,indent=2)+"\n")
    print(path)
    return 0 if report["passed"] else 1

if __name__ == "__main__":
    raise SystemExit(main())
