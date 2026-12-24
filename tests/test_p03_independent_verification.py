import copy
import unittest

import support
from semantic_math_compile.compiler import compile_request
from independent_math_verifier.codec import digest_of
from independent_math_verifier.verifier import verify_claims, verify_report, record_is_current, load_registry

REGISTRY = load_registry(support.REGISTRY_PATH)
FIXTURES = support.load_fixtures()
BENCH_A = {"TP": 90, "FN": 10, "TN": 180, "FP": 20}
BENCH_B = {"TP": 60, "FN": 40, "TN": 90, "FP": 10}
ZERO_NEG = {"TP": 4, "FN": 0, "TN": 0, "FP": 0}


def fresh(cells, name="benchmark-a", metrics=None, policy=support.POLICY, registry=None):
    registry = registry or REGISTRY
    out = support.run_pipeline(support.request_for(name, cells, metrics=metrics, policy=policy), registry)
    return out["compiled"]["source_record"], copy.deepcopy(out["compiled"]["spec"]), copy.deepcopy(out["report"]), out["record"]


def result_for(report: dict, metric: str) -> dict:
    return next(entry for entry in report["results"] if entry["metric"] == metric)


def value_for(report: dict, identifier: str) -> dict:
    return next(entry for entry in report["values"] if entry["operation_id"] == identifier)


def set_result(report, metric, key, value):
    result_for(report, metric)[key] = value


def drop_result(report, metric):
    report["results"] = [entry for entry in report["results"] if entry["metric"] != metric]


def set_value(report, identifier, value):
    value_for(report, identifier)["value"] = value


def codes_of(record: dict) -> list:
    return [failure["code"] for failure in record["failures"]]


class IndependentVerificationTests(unittest.TestCase):
    def test_exact_benchmarks_are_authorized_with_five_of_five_verified_results(self):
        for cells, name in ((BENCH_A, "benchmark-a"), (BENCH_B, "benchmark-b")):
            with self.subTest(name=name):
                _, _, _, record = fresh(cells, name=name)
                self.assertEqual(record["release"]["decision"], "AUTHORIZED")
                self.assertEqual([state["state"] for state in record["result_states"]], ["VERIFIED_EXACT"] * 5)

    def test_undefined_quantities_are_verified_as_undefined_and_release_is_authorized(self):
        _, _, _, record = fresh(ZERO_NEG, name="zero-negatives")
        states = {state["metric"]: state["state"] for state in record["result_states"]}
        self.assertEqual(states["SPECIFICITY"], "VERIFIED_UNDEFINED")
        self.assertEqual(states["NPV"], "VERIFIED_UNDEFINED")
        self.assertEqual(states["SENSITIVITY"], "VERIFIED_EXACT")
        self.assertEqual(record["release"]["decision"], "AUTHORIZED")

    def test_decimal_approximations_are_distinguished_from_exact_representations(self):
        _, _, _, record = fresh(BENCH_A)
        decimal_states = {state["metric"]: state["decimal_state"] for state in record["result_states"]}
        self.assertEqual(decimal_states["PPV"], "VERIFIED_APPROXIMATION")
        self.assertEqual(decimal_states["SENSITIVITY"], "VERIFIED_EXACT")

    def test_tampered_reports_are_all_detected_and_block_release(self):
        source, spec, good, _ = fresh(BENCH_A)
        mutations = [
            ("value-numerator-altered", lambda r: set_result(r, "SENSITIVITY", "value", {"numerator": 10, "denominator": 10}), "VALUE_MISMATCH"),
            ("non-canonical-representation", lambda r: set_result(r, "SENSITIVITY", "value", {"numerator": 18, "denominator": 20}), "NON_CANONICAL_RATIONAL"),
            ("status-flipped-to-undefined", lambda r: (set_result(r, "SENSITIVITY", "status", "UNDEFINED"), set_result(r, "SENSITIVITY", "value", None), set_result(r, "SENSITIVITY", "undefined_reason", "ZERO_DENOMINATOR"), set_result(r, "SENSITIVITY", "undefined_operand", "sum.ACTUAL_POSITIVE"), set_result(r, "SENSITIVITY", "decimal", None)), "UNDEFINED_REPRESENTATION"),
            ("denominator-sum-altered", lambda r: set_value(r, "sum.ACTUAL_POSITIVE", 101), "VALUE_MISMATCH"),
            ("input-altered", lambda r: set_value(r, "in.TP", 91), "VALUE_MISMATCH"),
            ("formula-identity-altered", lambda r: set_result(r, "PPV", "formula_id", "CM.METRIC.NPV.v1"), "IDENTITY_MISMATCH"),
            ("operands-substituted", lambda r: set_result(r, "SENSITIVITY", "operands", {"numerator": "in.TP", "denominator": "sum.TOTAL"}), "IDENTITY_MISMATCH"),
            ("rendering-altered", lambda r: set_result(r, "NPV", "rendering", "NPV = TN / (TN + TP)"), "IDENTITY_MISMATCH"),
            ("decimal-altered", lambda r: set_result(r, "PPV", "decimal", dict(result_for(r, "PPV")["decimal"], text="81.83")), "DECIMAL_MISMATCH"),
            ("result-removed", lambda r: drop_result(r, "SENSITIVITY"), "MISSING_RESULT"),
            ("result-duplicated", lambda r: r["results"].append(copy.deepcopy(result_for(r, "PPV"))), "DUPLICATE_RESULT"),
            ("unexpected-result", lambda r: r["results"].append(dict(copy.deepcopy(result_for(r, "PPV")), operation_id="metric.F1", metric="F1")), "UNEXPECTED_RESULT"),
            ("unexpected-member", lambda r: r.__setitem__("verified", True), "MALFORMED_REPORT"),
            ("false-status-claim", lambda r: set_result(r, "SENSITIVITY", "status", "VERIFIED_EXACT"), "MALFORMED_REPORT"),
            ("float-numerator", lambda r: set_result(r, "SENSITIVITY", "value", {"numerator": 9.0, "denominator": 10}), "MALFORMED_REPORT"),
            ("boolean-input", lambda r: set_value(r, "in.TP", True), "MALFORMED_REPORT"),
            ("spec-digest-altered", lambda r: r.__setitem__("spec_digest", "0" * 64), "SPEC_DIGEST_MISMATCH"),
        ]
        detected = 0
        for name, mutate, expected_code in mutations:
            with self.subTest(mutation=name):
                report = copy.deepcopy(good)
                mutate(report)
                record = verify_report(source, spec, report, REGISTRY)
                self.assertEqual(record["release"]["decision"], "BLOCKED")
                self.assertIn(expected_code, codes_of(record))
                detected += 1
        self.assertEqual(detected, len(mutations))

    def test_recomputed_digests_do_not_establish_correctness(self):
        source, spec, report, _ = fresh(BENCH_A)
        set_value(report, "sum.PREDICTED_POSITIVE", 111)
        record = verify_report(source, spec, report, REGISTRY)
        self.assertEqual(record["release"]["decision"], "BLOCKED")
        self.assertEqual(record["report_digest"], digest_of(report))

    def test_failed_upstream_dependency_blocks_only_its_dependents(self):
        source, spec, report, _ = fresh(BENCH_A)
        set_value(report, "sum.PREDICTED_POSITIVE", 111)
        record = verify_report(source, spec, report, REGISTRY)
        states = {state["operation_id"]: state["state"] for state in record["operation_states"]}
        self.assertEqual(states["sum.PREDICTED_POSITIVE"], "FAILED")
        self.assertEqual(states["metric.PPV"], "BLOCKED_UPSTREAM")
        self.assertEqual(states["metric.SENSITIVITY"], "VERIFIED_EXACT")
        self.assertEqual(record["release"]["decision"], "BLOCKED")
        self.assertIn("metric.PPV", record["release"]["blocking_operation_ids"])

    def test_substitutions_in_the_specification_are_classified(self):
        source, spec, report, _ = fresh(BENCH_A)

        def ratio(entry_spec, metric):
            return next(op for op in entry_spec["operations"] if op["operation_id"] == "metric." + metric)

        cases = {
            "DENOMINATOR_SUBSTITUTION": lambda s: ratio(s, "PPV").__setitem__("denominator", "sum.ACTUAL_POSITIVE"),
            "NUMERATOR_SUBSTITUTION": lambda s: ratio(s, "SENSITIVITY").__setitem__("numerator", "sum.ACTUAL_POSITIVE"),
            "FORMULA_MISMATCH": lambda s: ratio(s, "NPV").__setitem__("formula_id", "CM.METRIC.PPV.v1"),
            "OPERAND_SUBSTITUTION": lambda s: s["inputs"][0].__setitem__("value", 91),
            "SOURCE_RECORD_MISMATCH": lambda s: s["source"].__setitem__("record_digest", "0" * 64),
        }
        for expected_code, change in cases.items():
            with self.subTest(code=expected_code):
                tampered = copy.deepcopy(spec)
                change(tampered)
                record = verify_report(source, tampered, report, REGISTRY)
                self.assertEqual(record["release"]["decision"], "BLOCKED")
                self.assertEqual(codes_of(record), [expected_code])

    def test_declared_substitution_in_the_source_record_is_rejected(self):
        source, spec, report, _ = fresh(BENCH_A, metrics=["PPV"])
        tampered_source = copy.deepcopy(source)
        tampered_source["operand_declarations"] = [{"metric": "PPV", "numerator": "TRUE_POSITIVE", "denominator": "ACTUAL_POSITIVE"}]
        record = verify_report(tampered_source, spec, report, REGISTRY)
        self.assertEqual(record["release"]["decision"], "BLOCKED")
        self.assertEqual(codes_of(record), ["DENOMINATOR_SUBSTITUTION"])

    def test_binding_records_are_invalidated_when_any_bound_element_changes(self):
        source, spec, report, record = fresh(BENCH_A)
        self.assertTrue(record_is_current(record, source, spec, report, REGISTRY))
        changed = copy.deepcopy(report)
        set_result(changed, "NPV", "rendering", "NPV = TN / (TN + FN)")
        self.assertFalse(record_is_current(record, source, spec, changed, REGISTRY))

    def test_registry_disagreeing_with_textbook_definitions_blocks_everything(self):
        broken = copy.deepcopy(REGISTRY)
        for formula in broken["formulas"]:
            if formula.get("metric") == "PPV":
                formula["denominator_type"] = "ACTUAL_POSITIVE"
        source, spec, report, _ = fresh(BENCH_A, registry=REGISTRY)
        record = verify_report(source, spec, report, broken)
        self.assertEqual(record["release"]["decision"], "BLOCKED")
        self.assertEqual(codes_of(record), ["REGISTRY_TEXTBOOK_MISMATCH"])

    def test_observed_maintainer_claims_reproduce_three_of_ten_and_block(self):
        observed = FIXTURES["observed_maintainer_claims"]
        labels = {"benchmark-a": "benchmark-A", "benchmark-b": "benchmark-B"}
        total_correct = 0
        for name, cells in (("benchmark-a", BENCH_A), ("benchmark-b", BENCH_B)):
            with self.subTest(name=name):
                compiled = compile_request(support.request_for(name, cells), REGISTRY)
                claimed = observed[labels[name]]
                claims = {"schema": "semantic-compilation.math-claims/1", "claims": [
                    {"metric": metric, "decimal": claimed[metric], "places": 2, "unit": "PERCENT", "rounding": "HALF_EVEN"}
                    for metric in support.METRICS]}
                record = verify_claims(compiled["source_record"], claims, REGISTRY)
                verified = sorted(state["metric"] for state in record["claim_states"] if state["state"] in ("VERIFIED_EXACT", "VERIFIED_APPROXIMATION"))
                self.assertEqual(verified, sorted(observed["expected_correct"][labels[name]]))
                self.assertEqual(record["release"]["decision"], "BLOCKED")
                self.assertIn("CONSTANT_OUTPUT_COLLAPSE", codes_of(record))
                total_correct += len(verified)
        self.assertEqual(total_correct, 3)

    def test_approximate_claims_are_accepted_only_within_the_stated_rounding(self):
        compiled = compile_request(support.request_for("benchmark-a", BENCH_A, metrics=["PPV"]), REGISTRY)
        for decimal, expected in (("81.82", "VERIFIED_APPROXIMATION"), ("81.83", "FAILED")):
            with self.subTest(decimal=decimal):
                claims = {"schema": "semantic-compilation.math-claims/1", "claims": [{"metric": "PPV", "decimal": decimal, "places": 2, "unit": "PERCENT", "rounding": "HALF_EVEN"}]}
                record = verify_claims(compiled["source_record"], claims, REGISTRY)
                self.assertEqual(record["claim_states"][0]["state"], expected)

    def test_exact_claims_for_every_metric_are_authorized(self):
        compiled = compile_request(support.request_for("benchmark-a", BENCH_A), REGISTRY)
        exact = {"SENSITIVITY": (9, 10), "SPECIFICITY": (9, 10), "PPV": (9, 11), "NPV": (18, 19), "ACCURACY": (9, 10)}
        claims = {"schema": "semantic-compilation.math-claims/1", "claims": [{"metric": m, "numerator": n, "denominator": d} for m, (n, d) in exact.items()]}
        record = verify_claims(compiled["source_record"], claims, REGISTRY)
        self.assertEqual(record["release"]["decision"], "AUTHORIZED")

    def test_claim_defects_are_classified(self):
        compiled = compile_request(support.request_for("zero-negatives", ZERO_NEG), REGISTRY)
        claims = {"schema": "semantic-compilation.math-claims/1", "claims": [
            {"metric": "SENSITIVITY", "numerator": 1, "denominator": 1},
            {"metric": "SENSITIVITY", "numerator": 1, "denominator": 1},
            {"metric": "F1", "undefined": True},
            {"metric": "SPECIFICITY", "undefined": True},
            {"metric": "NPV", "numerator": 1, "denominator": 1},
            {"metric": "PPV", "numerator": 1, "denominator": 1},
        ]}
        record = verify_claims(compiled["source_record"], claims, REGISTRY)
        codes = codes_of(record)
        for code in ("DUPLICATE_CLAIM", "UNEXPECTED_CLAIM", "MISSING_CLAIM"):
            self.assertIn(code, codes)
        self.assertEqual(record["release"]["decision"], "BLOCKED")
        false_claim = {"schema": "semantic-compilation.math-claims/1", "claims": [dict({"metric": "SENSITIVITY", "undefined": True}, verified=True)]}
        self.assertEqual(codes_of(verify_claims(compiled["source_record"], false_claim, REGISTRY)), ["MALFORMED_CLAIMS"])

    def test_undefined_claims_are_verified_only_when_the_quantity_is_undefined(self):
        compiled = compile_request(support.request_for("zero-negatives", ZERO_NEG, metrics=["SENSITIVITY", "SPECIFICITY"]), REGISTRY)
        claims = {"schema": "semantic-compilation.math-claims/1", "claims": [
            {"metric": "SENSITIVITY", "undefined": True},
            {"metric": "SPECIFICITY", "undefined": True}]}
        record = verify_claims(compiled["source_record"], claims, REGISTRY)
        states = {state["metric"]: state["state"] for state in record["claim_states"]}
        self.assertEqual(states, {"SENSITIVITY": "FAILED", "SPECIFICITY": "VERIFIED_UNDEFINED"})


class ResourceBoundaryVerificationTests(unittest.TestCase):
    def test_out_of_range_reports_are_blocked_without_uncaught_exceptions(self):
        source, spec, report, _ = fresh(BENCH_A)
        set_value(report, "in.TP", 2 ** 60)
        record = verify_report(source, spec, report, REGISTRY)
        self.assertEqual(record["release"]["decision"], "BLOCKED")
        self.assertIn("LIMIT_EXCEEDED", codes_of(record))

    def test_maximal_admissible_counts_verify_exactly(self):
        bound = REGISTRY["limits"]["max_input_value"]
        cells = {"TP": bound, "FN": bound, "TN": bound, "FP": bound}
        _, _, _, record = fresh(cells, name="maximal-counts")
        self.assertEqual(record["release"]["decision"], "AUTHORIZED")


if __name__ == "__main__":
    unittest.main()
