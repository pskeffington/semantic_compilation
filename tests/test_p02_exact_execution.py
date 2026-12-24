import copy
import hashlib
import os
import subprocess
import sys
import tempfile
import unittest

import support
from exact_math_execution.codec import Rejection, dump_canonical
from exact_math_execution.executor import execute_specification, topological_order, load_registry

REGISTRY = load_registry(support.REGISTRY_PATH)
FIXTURES = support.load_fixtures()
POLICY_FRACTION_2 = {"rounding": "HALF_EVEN", "places": 2, "unit": "FRACTION"}


def compiled_for(cells: dict, metrics=None, policy=support.POLICY, registry=None, name="case-x"):
    from semantic_math_compile.compiler import compile_request
    registry = registry or REGISTRY
    return compile_request(support.request_for(name, cells, metrics=metrics, policy=policy), registry)


def assert_expected(testcase, report, expected: dict):
    observed = {entry["metric"]: entry for entry in report["results"]}
    testcase.assertEqual(sorted(observed), sorted(expected))
    for metric, want in expected.items():
        entry = observed[metric]
        testcase.assertEqual(entry["status"], want["status"], metric)
        if want["status"] == "EXACT":
            testcase.assertEqual((entry["value"]["numerator"], entry["value"]["denominator"]), (want["numerator"], want["denominator"]), metric)
            testcase.assertEqual(entry["decimal"]["text"], want["decimal"], metric)
        else:
            testcase.assertIsNone(entry["value"], metric)
            testcase.assertEqual(entry["undefined_reason"], "ZERO_DENOMINATOR", metric)
            testcase.assertEqual(entry["undefined_operand"], want["undefined_operand"], metric)
            testcase.assertIsNone(entry["decimal"], metric)


class ExactExecutionTests(unittest.TestCase):
    def test_both_biomedical_benchmarks_produce_five_of_five_exact_results(self):
        matched = {}
        for case in FIXTURES["cases"]:
            if case["case_id"] not in ("benchmark-A", "benchmark-B"):
                continue
            with self.subTest(case=case["case_id"]):
                report = execute_specification(compiled_for(case["cells"], name=case["case_id"].lower())["spec"], REGISTRY)
                assert_expected(self, report, case["expected"])
                matched[case["case_id"]] = sum(1 for entry in report["results"] if entry["status"] == "EXACT")
        self.assertEqual(matched, {"benchmark-A": 5, "benchmark-B": 5})

    def test_every_fixture_case_matches_its_independent_expectation(self):
        for case in FIXTURES["cases"]:
            with self.subTest(case=case["case_id"]):
                report = execute_specification(compiled_for(case["cells"], name=case["case_id"].lower())["spec"], REGISTRY)
                assert_expected(self, report, case["expected"])

    def test_formula_renderings_come_from_registry_templates(self):
        templates = {formula["formula_id"]: formula["rendering"] for formula in REGISTRY["formulas"] if formula["kind"] == "RATIO"}
        report = execute_specification(compiled_for({"TP": 90, "FN": 10, "TN": 180, "FP": 20})["spec"], REGISTRY)
        for entry in report["results"]:
            self.assertEqual(entry["rendering"], templates[entry["formula_id"]])

    def test_proportional_count_scaling_leaves_metrics_unchanged(self):
        base = execute_specification(compiled_for({"TP": 60, "FN": 40, "TN": 90, "FP": 10})["spec"], REGISTRY)
        expected = [(e["metric"], e["value"]) for e in base["results"]]
        for factor in (2, 3, 7, 1000):
            scaled = {"TP": 60 * factor, "FN": 40 * factor, "TN": 90 * factor, "FP": 10 * factor}
            report = execute_specification(compiled_for(scaled)["spec"], REGISTRY)
            self.assertEqual([(e["metric"], e["value"]) for e in report["results"]], expected, factor)

    def test_class_label_permutation_exchanges_metrics_exactly(self):
        swapped = execute_specification(compiled_for({"TP": 90, "FN": 10, "TN": 60, "FP": 40})["spec"], REGISTRY)
        values = {entry["metric"]: (entry["value"]["numerator"], entry["value"]["denominator"]) for entry in swapped["results"]}
        self.assertEqual(values, {"SENSITIVITY": (9, 10), "SPECIFICITY": (3, 5), "PPV": (9, 13), "NPV": (6, 7), "ACCURACY": (3, 4)})

    def test_zero_event_cells_are_explicitly_undefined_not_zero(self):
        report = execute_specification(compiled_for({"TP": 0, "FN": 0, "TN": 5, "FP": 3})["spec"], REGISTRY)
        sensitivity = next(entry for entry in report["results"] if entry["metric"] == "SENSITIVITY")
        self.assertEqual(sensitivity["status"], "UNDEFINED")
        self.assertIsNone(sensitivity["value"])

    def test_decimal_tie_handling_follows_the_declared_policy(self):
        cases = [
            ({"TP": 1, "FN": 7}, {"rounding": "HALF_EVEN", "places": 2, "unit": "FRACTION"}, "0.12"),
            ({"TP": 3, "FN": 5}, {"rounding": "HALF_EVEN", "places": 2, "unit": "FRACTION"}, "0.38"),
            ({"TP": 2, "FN": 1}, {"rounding": "HALF_EVEN", "places": 2, "unit": "FRACTION"}, "0.67"),
            ({"TP": 1, "FN": 7}, {"rounding": "HALF_UP", "places": 2, "unit": "FRACTION"}, "0.13"),
            ({"TP": 3, "FN": 5}, {"rounding": "HALF_UP", "places": 2, "unit": "FRACTION"}, "0.38"),
            ({"TP": 1, "FN": 7}, {"rounding": "TRUNCATE", "places": 2, "unit": "FRACTION"}, "0.12"),
            ({"TP": 3, "FN": 5}, {"rounding": "TRUNCATE", "places": 2, "unit": "FRACTION"}, "0.37"),
            ({"TP": 2, "FN": 1}, {"rounding": "TRUNCATE", "places": 2, "unit": "FRACTION"}, "0.66"),
            ({"TP": 1, "FN": 7}, {"rounding": "HALF_EVEN", "places": 0, "unit": "PERCENT"}, "12"),
            ({"TP": 1, "FN": 7}, {"rounding": "HALF_UP", "places": 0, "unit": "PERCENT"}, "13"),
        ]
        for cells, policy, expected_text in cases:
            with self.subTest(cells=cells, policy=policy):
                report = execute_specification(compiled_for(dict(cells, TN=0, FP=0), metrics=["SENSITIVITY"], policy=policy)["spec"], REGISTRY)
                self.assertEqual(report["results"][0]["decimal"]["text"], expected_text)

    def test_no_decimal_is_emitted_without_an_explicit_policy(self):
        report = execute_specification(compiled_for({"TP": 90, "FN": 10, "TN": 180, "FP": 20}, policy=None)["spec"], REGISTRY)
        self.assertTrue(all(entry["decimal"] is None for entry in report["results"]))

    def test_reports_are_byte_identical_across_processes_and_hash_seeds(self):
        digests = set()
        with tempfile.TemporaryDirectory() as directory:
            request_path = os.path.join(directory, "request.json")
            with open(request_path, "wb") as handle:
                handle.write(dump_canonical(support.request_for("benchmark-b", {"TP": 60, "FN": 40, "TN": 90, "FP": 10})))
            for seed in ("0", "1", "2"):
                environment = dict(os.environ, PYTHONHASHSEED=seed, PYTHONDONTWRITEBYTECODE="1")
                spec_dir = os.path.join(directory, "spec-" + seed)
                subprocess.run([sys.executable, "-B", "-m", "semantic_math_compile", "--request", request_path, "--out-dir", spec_dir],
                               cwd=support.P01_DIR, env=environment, check=True, capture_output=True)
                report_path = os.path.join(directory, "report-" + seed + ".json")
                subprocess.run([sys.executable, "-B", "-m", "exact_math_execution", "execute", "--spec", os.path.join(spec_dir, "spec.json"), "--out", report_path],
                               cwd=support.P02_DIR, env=environment, check=True, capture_output=True)
                with open(report_path, "rb") as handle:
                    digests.add(hashlib.sha256(handle.read()).hexdigest())
        self.assertEqual(len(digests), 1)

    def test_operation_count_limit_is_enforced(self):
        spec = copy.deepcopy(compiled_for({"TP": 90, "FN": 10, "TN": 180, "FP": 20})["spec"])
        spec["inputs"] = spec["inputs"] + [copy.deepcopy(spec["inputs"][0]) for _ in range(40)]
        with self.assertRaises(Rejection) as caught:
            execute_specification(spec, REGISTRY)
        self.assertEqual(caught.exception.code, "LIMIT_EXCEEDED")

    def test_oversized_input_value_is_enforced(self):
        spec = copy.deepcopy(compiled_for({"TP": 90, "FN": 10, "TN": 180, "FP": 20})["spec"])
        spec["inputs"][0]["value"] = REGISTRY["limits"]["max_input_value"] + 1
        with self.assertRaises(Rejection) as caught:
            execute_specification(spec, REGISTRY)
        self.assertEqual(caught.exception.code, "LIMIT_EXCEEDED")

    def test_intermediate_bit_length_limit_is_enforced(self):
        tight = copy.deepcopy(REGISTRY)
        tight["limits"]["max_intermediate_bits"] = 40
        compiled = compiled_for({"TP": 2 ** 39, "FN": 2 ** 39, "TN": 0, "FP": 0}, metrics=["SENSITIVITY"], policy=None, registry=tight)
        with self.assertRaises(Rejection) as caught:
            execute_specification(compiled["spec"], tight)
        self.assertEqual(caught.exception.code, "LIMIT_EXCEEDED")

    def test_malformed_specifications_are_rejected(self):
        good = compiled_for({"TP": 90, "FN": 10, "TN": 180, "FP": 20})["spec"]

        def mutate(change):
            spec = copy.deepcopy(good)
            change(spec)
            return spec

        cases = {
            "REGISTRY_MISMATCH": lambda s: s.__setitem__("registry_digest", "0" * 64),
            "UNKNOWN_FORMULA": lambda s: s["operations"][0].__setitem__("formula_id", "CM.METRIC.F1.v1"),
            "DENOMINATOR_SUBSTITUTION": lambda s: next(op for op in s["operations"] if op["operation_id"] == "metric.PPV").__setitem__("denominator", "in.TP"),
            "NUMERATOR_SUBSTITUTION": lambda s: next(op for op in s["operations"] if op["operation_id"] == "metric.PPV").__setitem__("numerator", "sum.PREDICTED_POSITIVE"),
            "DUPLICATE_ID": lambda s: s["operations"].append(copy.deepcopy(s["operations"][0])),
            "INCOMPLETE_BINDING": lambda s: s.__setitem__("inputs", s["inputs"][:3]),
            "REQUESTED_MISMATCH": lambda s: s.__setitem__("requested_metrics", ["PPV"]),
            "INVALID_POLICY": lambda s: s.__setitem__("decimal_policy", {"rounding": "ROUND_DOWN", "places": 2, "unit": "PERCENT"}),
        }
        for expected_code, change in cases.items():
            with self.subTest(code=expected_code):
                with self.assertRaises(Rejection) as caught:
                    execute_specification(mutate(change), REGISTRY)
                self.assertEqual(caught.exception.code, expected_code)

    def test_dependency_cycles_are_rejected(self):
        nodes = {
            "a": {"kind": "sum", "operand_type": "ACTUAL_POSITIVE", "formula_id": "x", "arguments": ["b"]},
            "b": {"kind": "sum", "operand_type": "TOTAL", "formula_id": "x", "arguments": ["a"]},
        }
        with self.assertRaises(Rejection) as caught:
            topological_order(nodes)
        self.assertEqual(caught.exception.code, "CYCLE")


if __name__ == "__main__":
    unittest.main()
