import json
import os
import sys

TESTS_DIR = os.path.dirname(os.path.abspath(__file__))
CANDIDATE_ROOT = os.path.dirname(TESTS_DIR)
REPOSITORY_ROOT = os.path.dirname(os.path.dirname(CANDIDATE_ROOT))
P01_DIR = os.path.join(CANDIDATE_ROOT, "p01")
P02_DIR = os.path.join(CANDIDATE_ROOT, "p02")
P03_DIR = os.path.join(CANDIDATE_ROOT, "p03")
REGISTRY_PATH = os.path.join(CANDIDATE_ROOT, "contracts", "confusion-registry.v1.json")
FIXTURE_PATH = os.path.join(CANDIDATE_ROOT, "fixtures", "a06-fixtures.json")
for directory in (P03_DIR, P02_DIR, P01_DIR):
    if directory not in sys.path:
        sys.path.insert(0, directory)

from semantic_math_compile.compiler import compile_request, load_registry as load_registry_p01
from exact_math_execution.executor import execute_specification, load_registry as load_registry_p02
from independent_math_verifier.verifier import verify_claims, verify_report, record_is_current, load_registry as load_registry_p03

METRICS = ["SENSITIVITY", "SPECIFICITY", "PPV", "NPV", "ACCURACY"]
POLICY = {"rounding": "HALF_EVEN", "places": 2, "unit": "PERCENT"}


def load_fixtures() -> dict:
    with open(FIXTURE_PATH, encoding="utf-8") as handle:
        return json.load(handle)


def request_for(name: str, cells: dict, metrics=None, policy=POLICY, **extra) -> dict:
    document = {
        "schema": "semantic-compilation.math-request/1",
        "specification_id": name,
        "source_id": "source-" + name,
        "cells": cells,
        "metrics": list(METRICS if metrics is None else metrics),
    }
    if policy is not None:
        document["decimal_policy"] = policy
    document.update(extra)
    return document


def run_pipeline(request: dict, registry: dict | None = None) -> dict:
    registry = registry or load_registry_p03(REGISTRY_PATH)
    compiled = compile_request(request, registry)
    report = execute_specification(compiled["spec"], registry)
    record = verify_report(compiled["source_record"], compiled["spec"], report, registry)
    return {"compiled": compiled, "report": report, "record": record}
