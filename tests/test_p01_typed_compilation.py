import copy
import unittest

import support
from semantic_math_compile.codec import MAX_SAFE_INTEGER, Rejection, parse_document
from semantic_math_compile.compiler import compile_request

BENCH_A = {"TP": 90, "FN": 10, "TN": 180, "FP": 20}
REGISTRY = support.load_registry_p01(support.REGISTRY_PATH)


def code_of(request: dict) -> str:
    try:
        compile_request(request, REGISTRY)
    except Rejection as rejection:
        return rejection.code
    return "ACCEPTED"


class TypedCompilationTests(unittest.TestCase):
    def test_operations_carry_explicit_identifiers_and_typed_operands(self):
        compiled = compile_request(support.request_for("benchmark-a", BENCH_A), REGISTRY)
        spec = compiled["spec"]
        self.assertEqual([entry["operation_id"] for entry in spec["inputs"]], ["in.TP", "in.FN", "in.TN", "in.FP"])
        self.assertEqual([entry["operand_type"] for entry in spec["inputs"]], ["TRUE_POSITIVE", "FALSE_NEGATIVE", "TRUE_NEGATIVE", "FALSE_POSITIVE"])
        ppv = next(op for op in spec["operations"] if op["operation_id"] == "metric.PPV")
        self.assertEqual((ppv["numerator"], ppv["denominator"]), ("in.TP", "sum.PREDICTED_POSITIVE"))
        self.assertEqual(ppv["formula_id"], "CM.METRIC.PPV.v1")

    def test_digest_is_independent_of_input_ordering(self):
        forward = compile_request(support.request_for("benchmark-a", BENCH_A, metrics=["PPV", "NPV", "SENSITIVITY"]), REGISTRY)
        reordered_cells = dict(reversed(list(BENCH_A.items())))
        backward = compile_request(support.request_for("benchmark-a", reordered_cells, metrics=["SENSITIVITY", "NPV", "PPV"]), REGISTRY)
        self.assertEqual(forward["spec_digest"], backward["spec_digest"])

    def test_correct_declarations_are_accepted(self):
        request = support.request_for("benchmark-a", BENCH_A, metrics=["PPV"], operand_declarations=[
            {"metric": "PPV", "numerator": "TRUE_POSITIVE", "denominator": "PREDICTED_POSITIVE"}])
        self.assertEqual(code_of(request), "ACCEPTED")

    def test_denominator_substitution_is_rejected(self):
        request = support.request_for("benchmark-a", BENCH_A, metrics=["PPV"], operand_declarations=[
            {"metric": "PPV", "numerator": "TRUE_POSITIVE", "denominator": "ACTUAL_POSITIVE"}])
        self.assertEqual(code_of(request), "DENOMINATOR_SUBSTITUTION")

    def test_numerator_substitution_is_rejected(self):
        request = support.request_for("benchmark-a", BENCH_A, metrics=["SENSITIVITY"], operand_declarations=[
            {"metric": "SENSITIVITY", "numerator": "PREDICTED_POSITIVE", "denominator": "ACTUAL_POSITIVE"}])
        self.assertEqual(code_of(request), "NUMERATOR_SUBSTITUTION")

    def test_consistent_declared_marginals_are_accepted_and_contradictions_rejected(self):
        ok = support.request_for("benchmark-a", BENCH_A, declared_marginals={"ACTUAL_POSITIVE": 100, "TOTAL": 300})
        self.assertEqual(code_of(ok), "ACCEPTED")
        bad = support.request_for("benchmark-a", BENCH_A, declared_marginals={"ACTUAL_POSITIVE": 101})
        self.assertEqual(code_of(bad), "CONTRADICTORY_BINDING")

    def test_cell_type_names_are_not_marginal_operands(self):
        self.assertEqual(code_of(support.request_for("benchmark-a", BENCH_A, declared_marginals={"TRUE_POSITIVE": 90})), "UNKNOWN_OPERAND_TYPE")

    def test_incomplete_matrix_is_rejected_without_inference(self):
        cells = {"TP": 90, "FN": 10, "TN": 180}
        self.assertEqual(code_of(support.request_for("benchmark-a", cells)), "INCOMPLETE_BINDING")

    def test_unknown_cell_and_ambiguous_binding_are_rejected(self):
        self.assertEqual(code_of(support.request_for("benchmark-a", dict(BENCH_A, TX=1))), "UNKNOWN_CELL")
        self.assertEqual(code_of(support.request_for("benchmark-a", dict(BENCH_A, TP=[90, 91]))), "AMBIGUOUS_BINDING")

    def test_operand_type_errors_are_rejected(self):
        for value in ("90", True, 90.0, None):
            with self.subTest(value=value):
                self.assertEqual(code_of(support.request_for("benchmark-a", dict(BENCH_A, TP=value))), "TYPE_ERROR")

    def test_domain_and_oversized_counts_are_rejected(self):
        self.assertEqual(code_of(support.request_for("benchmark-a", dict(BENCH_A, TP=-1))), "DOMAIN_ERROR")
        bound = REGISTRY["limits"]["max_input_value"]
        self.assertEqual(code_of(support.request_for("benchmark-a", dict(BENCH_A, TP=bound + 1))), "LIMIT_EXCEEDED")
        self.assertEqual(code_of(support.request_for("benchmark-a", dict(BENCH_A, TP=bound))), "ACCEPTED")
        self.assertEqual(code_of(support.request_for("benchmark-a", dict(BENCH_A, TP=MAX_SAFE_INTEGER))), "LIMIT_EXCEEDED")
        self.assertLessEqual(4 * bound, MAX_SAFE_INTEGER)

    def test_metric_identifiers_are_closed_and_unique(self):
        self.assertEqual(code_of(support.request_for("benchmark-a", BENCH_A, metrics=["F1"])), "UNKNOWN_METRIC")
        self.assertEqual(code_of(support.request_for("benchmark-a", BENCH_A, metrics=["PPV", "PPV"])), "DUPLICATE_METRIC")
        self.assertEqual(code_of(support.request_for("benchmark-a", BENCH_A, metrics=[])), "EMPTY_REQUEST")
        self.assertEqual(code_of(support.request_for("benchmark-a", BENCH_A, metrics=["PPV"] * 9)), "LIMIT_EXCEEDED")

    def test_decimal_policy_is_validated(self):
        self.assertEqual(code_of(support.request_for("benchmark-a", BENCH_A, policy={"rounding": "ROUND_DOWN", "places": 2, "unit": "PERCENT"})), "INVALID_POLICY")
        self.assertEqual(code_of(support.request_for("benchmark-a", BENCH_A, policy={"rounding": "HALF_UP", "places": 13, "unit": "PERCENT"})), "INVALID_POLICY")
        self.assertEqual(code_of(support.request_for("benchmark-a", BENCH_A, policy={"rounding": "HALF_UP", "places": 2, "unit": "PER_MILLE"})), "INVALID_POLICY")

    def test_envelope_members_and_schema_are_closed(self):
        self.assertEqual(code_of(support.request_for("benchmark-a", BENCH_A, verified=True)), "UNKNOWN_MEMBER")
        broken = support.request_for("benchmark-a", BENCH_A)
        broken["schema"] = "semantic-compilation.math-request/2"
        self.assertEqual(code_of(broken), "INVALID_REQUEST")
        missing = support.request_for("benchmark-a", BENCH_A)
        del missing["source_id"]
        self.assertEqual(code_of(missing), "MISSING_MEMBER")

    def test_malformed_and_hostile_documents_are_rejected_before_compilation(self):
        with self.assertRaises(Rejection) as duplicate:
            parse_document(b'{"schema": "a", "schema": "b"}')
        self.assertEqual(duplicate.exception.code, "DUPLICATE_KEY")
        with self.assertRaises(Rejection) as oversized_integer:
            parse_document(b'{"x": ' + b"9" * 5000 + b"}")
        self.assertIn(oversized_integer.exception.code, ("INVALID_JSON", "LIMIT_EXCEEDED"))
        with self.assertRaises(Rejection) as nesting:
            parse_document(b"[" * 200000)
        self.assertEqual(nesting.exception.code, "LIMIT_EXCEEDED")
        with self.assertRaises(Rejection) as size:
            parse_document(b" " * 300000)
        self.assertEqual(size.exception.code, "LIMIT_EXCEEDED")
        with self.assertRaises(Rejection) as bom:
            parse_document(b"\xef\xbb\xbf{}")
        self.assertEqual(bom.exception.code, "INVALID_JSON")
        with self.assertRaises(Rejection) as non_finite:
            parse_document(b'{"x": NaN}')
        self.assertEqual(non_finite.exception.code, "NON_FINITE_NUMBER")

    def test_compilation_does_not_mutate_its_input(self):
        request = support.request_for("benchmark-a", BENCH_A, metrics=["PPV"], operand_declarations=[
            {"metric": "PPV", "numerator": "TRUE_POSITIVE", "denominator": "PREDICTED_POSITIVE"}])
        before = copy.deepcopy(request)
        compile_request(request, REGISTRY)
        self.assertEqual(request, before)


if __name__ == "__main__":
    unittest.main()
