import json
import os
import platform
import resource
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
CANDIDATE = os.path.dirname(HERE)
sys.dont_write_bytecode = True
sys.path[:0] = [os.path.join(CANDIDATE, "p03"), os.path.join(CANDIDATE, "p02"), os.path.join(CANDIDATE, "p01")]
from semantic_math_compile.compiler import compile_request, load_registry as load_p01
from exact_math_execution.executor import execute_specification, load_registry as load_p02
from independent_math_verifier.verifier import verify_report, load_registry as load_p03

REGISTRY = os.path.join(CANDIDATE, "contracts", "confusion-registry.v1.json")
METRICS = ["SENSITIVITY", "SPECIFICITY", "PPV", "NPV", "ACCURACY"]
POLICY = {"rounding": "HALF_EVEN", "places": 2, "unit": "PERCENT"}


def request(name, cells):
    return {"schema": "semantic-compilation.math-request/1", "specification_id": name, "source_id": "measure-" + name,
            "cells": cells, "metrics": METRICS, "decimal_policy": POLICY}


def percentile(samples, fraction):
    ordered = sorted(samples)
    return ordered[min(len(ordered) - 1, round(fraction * (len(ordered) - 1)))]


def summarize(samples):
    microseconds = [value * 1e6 for value in samples]
    return {"n": len(samples), "p50_us": round(percentile(microseconds, 0.50), 1), "p95_us": round(percentile(microseconds, 0.95), 1), "max_us": round(max(microseconds), 1)}


def measure(label, cells, iterations):
    registries = load_p01(REGISTRY), load_p02(REGISTRY), load_p03(REGISTRY)
    body = request(label, cells)
    stages = {"compile": [], "execute": [], "verify": []}
    decision = None
    for _ in range(iterations):
        start = time.perf_counter()
        compiled = compile_request(body, registries[0])
        middle = time.perf_counter()
        report = execute_specification(compiled["spec"], registries[1])
        after_execute = time.perf_counter()
        record = verify_report(compiled["source_record"], compiled["spec"], report, registries[2])
        end = time.perf_counter()
        stages["compile"].append(middle - start)
        stages["execute"].append(after_execute - middle)
        stages["verify"].append(end - after_execute)
        decision = record["release"]["decision"]
    return {"case": label, "decision": decision, "stages": {name: summarize(values) for name, values in stages.items()}}


BOUND = load_p01(REGISTRY)["limits"]["max_input_value"]


def main() -> None:
    results = {
        "environment": {"python": platform.python_version(), "platform": platform.platform(), "machine": platform.machine()},
        "scope": "sandbox measurement only; not native macOS ARM64 qualification",
        "cases": [
            measure("benchmark-a", {"TP": 90, "FN": 10, "TN": 180, "FP": 20}, 2000),
            measure("benchmark-b", {"TP": 60, "FN": 40, "TN": 90, "FP": 10}, 2000),
            measure("maximum-admissible-counts", {"TP": BOUND, "FN": BOUND, "TN": BOUND, "FP": BOUND}, 500),
        ],
    }
    results["peak_resident_set_kib"] = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    with open(os.path.join(HERE, "measurements.json"), "w", encoding="utf-8") as handle:
        json.dump(results, handle, indent=2, sort_keys=True)
        handle.write("\n")
    for case in results["cases"]:
        print(case["case"], case["decision"], {stage: (values["p50_us"], values["p95_us"]) for stage, values in case["stages"].items()})
    print("peak_resident_set_kib", results["peak_resident_set_kib"])


if __name__ == "__main__":
    main()
