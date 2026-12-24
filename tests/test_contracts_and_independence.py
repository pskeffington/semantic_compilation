import ast
import hashlib
import io
import os
import sys
import tokenize
import unittest

import support
from semantic_math_compile.codec import canonical_text as canonical_p01
from exact_math_execution.codec import canonical_text as canonical_p02
from independent_math_verifier.codec import canonical_text as canonical_p03

PACKAGES = {
    "semantic_math_compile": os.path.join(support.P01_DIR, "semantic_math_compile"),
    "exact_math_execution": os.path.join(support.P02_DIR, "exact_math_execution"),
    "independent_math_verifier": os.path.join(support.P03_DIR, "independent_math_verifier"),
}
TEXTBOOK_TYPES = {
    "SENSITIVITY": ("TRUE_POSITIVE", "ACTUAL_POSITIVE"),
    "SPECIFICITY": ("TRUE_NEGATIVE", "ACTUAL_NEGATIVE"),
    "PPV": ("TRUE_POSITIVE", "PREDICTED_POSITIVE"),
    "NPV": ("TRUE_NEGATIVE", "PREDICTED_NEGATIVE"),
    "ACCURACY": ("CORRECT", "TOTAL"),
}
TEXTBOOK_SUM_ARGUMENTS = {
    "ACTUAL_POSITIVE": {"TRUE_POSITIVE", "FALSE_NEGATIVE"},
    "ACTUAL_NEGATIVE": {"TRUE_NEGATIVE", "FALSE_POSITIVE"},
    "PREDICTED_POSITIVE": {"TRUE_POSITIVE", "FALSE_POSITIVE"},
    "PREDICTED_NEGATIVE": {"TRUE_NEGATIVE", "FALSE_NEGATIVE"},
    "CORRECT": {"TRUE_POSITIVE", "TRUE_NEGATIVE"},
    "TOTAL": {"TRUE_POSITIVE", "FALSE_NEGATIVE", "TRUE_NEGATIVE", "FALSE_POSITIVE"},
}


def python_files(directory: str) -> list:
    found = []
    for root, _, names in os.walk(directory):
        found.extend(os.path.join(root, name) for name in names if name.endswith(".py"))
    return sorted(found)


def imported_modules(path: str) -> set:
    with open(path, encoding="utf-8") as handle:
        tree = ast.parse(handle.read(), filename=path)
    modules = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            modules.update(alias.name.split(".")[0] for alias in node.names)
        elif isinstance(node, ast.ImportFrom) and node.level == 0 and node.module:
            modules.add(node.module.split(".")[0])
    return modules


class ContractAndIndependenceTests(unittest.TestCase):
    def test_codec_is_byte_identical_across_the_three_packages(self):
        digests = set()
        for directory in PACKAGES.values():
            with open(os.path.join(directory, "codec.py"), "rb") as handle:
                digests.add(hashlib.sha256(handle.read()).hexdigest())
        self.assertEqual(len(digests), 1)

    def test_registry_formulas_match_independent_textbook_definitions(self):
        registry = support.load_registry_p03(support.REGISTRY_PATH)
        self.assertEqual(registry["contract"], "aqc-math-confusion/1.0.0")
        sums = {formula["output_type"]: formula for formula in registry["formulas"] if formula["kind"] == "SUM"}
        ratios = {formula["metric"]: formula for formula in registry["formulas"] if formula["kind"] == "RATIO"}
        self.assertEqual(set(sums), set(TEXTBOOK_SUM_ARGUMENTS))
        for output_type, arguments in TEXTBOOK_SUM_ARGUMENTS.items():
            self.assertEqual(set(sums[output_type]["arguments"]), arguments, output_type)
        self.assertEqual(set(ratios), set(TEXTBOOK_TYPES))
        for metric, (numerator, denominator) in TEXTBOOK_TYPES.items():
            self.assertEqual((ratios[metric]["numerator_type"], ratios[metric]["denominator_type"]), (numerator, denominator), metric)
        self.assertEqual(ratios["PPV"]["rendering"], "Positive predictive value = TP / (TP + FP)")

    def test_packages_import_only_the_standard_library_and_themselves(self):
        stdlib = set(sys.stdlib_module_names)
        for package, directory in PACKAGES.items():
            allowed = stdlib | {package}
            for path in python_files(directory):
                with self.subTest(module=os.path.relpath(path, support.CANDIDATE_ROOT)):
                    self.assertTrue(imported_modules(path) <= allowed, imported_modules(path) - allowed)

    def test_verifier_does_not_import_execution_or_arbitrary_precision_rational_code(self):
        verifier_directory = PACKAGES["independent_math_verifier"]
        for path in python_files(verifier_directory):
            modules = imported_modules(path)
            self.assertFalse(modules & {"exact_math_execution", "semantic_math_compile", "fractions", "decimal"}, path)
            with open(path, encoding="utf-8") as handle:
                self.assertNotIn("exact_math_execution", handle.read(), path)

    def test_no_package_imports_the_existing_oracle_in_production_code(self):
        for directory in PACKAGES.values():
            for path in python_files(directory):
                self.assertNotIn("reference_oracle", imported_modules(path), path)

    def test_production_code_has_no_comments_or_docstrings(self):
        for directory in PACKAGES.values():
            for path in python_files(directory):
                with open(path, "rb") as handle:
                    source = handle.read()
                comments = [token for token in tokenize.tokenize(io.BytesIO(source).readline) if token.type == tokenize.COMMENT]
                self.assertEqual(comments, [], path)
                tree = ast.parse(source.decode("utf-8"))
                for node in ast.walk(tree):
                    if isinstance(node, (ast.Module, ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef)) and node.body:
                        first = node.body[0]
                        self.assertFalse(isinstance(first, ast.Expr) and isinstance(getattr(first, "value", None), ast.Constant) and isinstance(first.value.value, str), path)

    def test_canonical_encoding_agrees_with_the_existing_reference_oracle(self):
        oracle_path = os.path.join(support.REPOSITORY_ROOT, "reference_oracle.py")
        if not os.path.exists(oracle_path):
            self.skipTest("BLOCKED: reference_oracle.py not found at " + oracle_path)
        sys.path.insert(0, support.REPOSITORY_ROOT)
        try:
            import reference_oracle
        finally:
            sys.path.remove(support.REPOSITORY_ROOT)
        samples = [
            None, True, False, 0, 9007199254740991, -9007199254740991, "", "x\"y\\z", "tab\there\nline\u0001", "caf\u00e9 \u20ac \U0001F600",
            [], [1, [2, [3]]], {}, {"b": 1, "a": [None, True]}, {"\u00e9": 1, "z": 2, "\U0001F600": 3, "A": 4}, {"nested": {"k": ["v", {"x": None}]}},
        ]
        for value in samples:
            with self.subTest(value=value):
                expected = reference_oracle.canonical_text(value)
                self.assertEqual(canonical_p01(value), expected)
                self.assertEqual(canonical_p02(value), expected)
                self.assertEqual(canonical_p03(value), expected)


if __name__ == "__main__":
    unittest.main()
