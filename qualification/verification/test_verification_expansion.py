import json
import os
import random
import struct
import subprocess
import sys
import unittest
from decimal import Decimal, getcontext
from fractions import Fraction
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import reference_canonicalizer as ref

getcontext().prec = 1500
RESULTS = HERE / "results"
RESULTS.mkdir(exist_ok=True)
MEASUREMENTS = {}
P01_JCS = os.environ.get("P01_JCS")
P02_SRC = os.environ.get("P02_SRC")
P02_REMEDIATED = os.environ.get("P02_REMEDIATED") == "1"
ONE_MIB = 1048576
CATEGORY_BY_CLASS = {"ERR_UNSAFE_INTEGER": "C-1", "ERR_FORBIDDEN_KEY": "C-2", "ERR_SIZE_LIMIT": "C-3", "ERR_VALUE_LIMIT": "C-3"}


def bits_to_double(bits):
    return struct.unpack("<d", struct.pack("<Q", bits))[0]


def double_to_bits(value):
    return struct.unpack("<Q", struct.pack("<d", value))[0]


def random_finite_nonzero(rng, count):
    values = []
    while len(values) < count:
        value = bits_to_double(rng.getrandbits(64))
        if value == value and abs(value) != float("inf") and value != 0:
            values.append(value)
    return values


def random_subnormal_magnitudes(rng, count):
    values = []
    while len(values) < count:
        value = bits_to_double(rng.getrandbits(52))
        if value != 0:
            values.append(value)
    return values


def next_up(value):
    return bits_to_double(double_to_bits(value) + 1)


def exact_decimal(rational):
    return format(Decimal(rational.numerator) / Decimal(rational.denominator), "f")


def repr_digits(magnitude):
    _, digit_tuple, _ = Decimal(repr(magnitude)).as_tuple()
    return "".join(map(str, digit_tuple)).rstrip("0")


def canonical_number(token):
    error_class, value = ref.admit_bytes(("[" + token + "]").encode("utf-8"))
    if error_class is not None:
        return None, error_class
    return ref.canonical_value(value[0]), None


def build_corpus():
    rng = random.Random(20261224)
    corpus = []
    boundary = ["0", "-0", "0.0", "1e-6", "1e-7", "0.1", "0.30000000000000004", "1.0000000000000002",
                "9007199254740991", "-9007199254740991", "9007199254740991.0", "9007199254740991.4",
                "9007199254740991.6", "9007199254740992", "9007199254740992.0", "9007199254740993", "1e15",
                "9e15", "1.7976931348623157e308", "1e400", "-1e400", "5e-324", "2.2250738585072014e-308",
                "2.2250738585072009e-308", "123456789012345678901234567890", "1E+2", "-0.0e-0", "1.5e-330",
                "0e999999"]
    corpus += [{"label": "boundary", "text": "[" + token + "]"} for token in boundary]
    corpus += [{"label": "random-double", "text": "[" + repr(value) + "]"} for value in random_finite_nonzero(rng, 300)]
    for _ in range(300):
        mantissa = str(rng.randint(10 ** 16, 10 ** 17 - 1))
        corpus.append({"label": "decimal-17", "text": "[" + mantissa + "e" + str(rng.randint(-330, 330)) + "]"})
    positives = [value for value in random_finite_nonzero(rng, 400) if value > 0 and value != float("inf")]
    for value in positives[:200]:
        successor = next_up(value)
        if successor == float("inf"):
            continue
        midpoint = (Fraction(value) + Fraction(successor)) / 2
        corpus.append({"label": "midpoint", "text": "[" + exact_decimal(midpoint) + "]"})
    names = ["a", "B", "\u00e9", "\uFFFD", "\U0001F600", "\uE000", "\uFFFF", "\u0000x", "ab", "a\u2028b",
             "\U00010000", "\uD7FF", "__proto_", "Constructor", "proto", "prototypes"]
    for _ in range(100):
        chosen = rng.sample(names, rng.randint(1, 6))
        obj = {name: rng.choice([1, 2.5, True, None, "s\u0001"]) for name in chosen}
        corpus.append({"label": "unicode-object", "text": json.dumps(obj, ensure_ascii=False)})
    corpus += [{"label": "forbidden", "text": t} for t in ['{"__proto__":1}', '{"x":{"constructor":{}}}', '{"prototype":"x"}', '{"a":[{"__proto__":null}]}']]
    corpus += [{"label": "duplicate", "text": '{"a":1,"a":2}'}]
    malformed = ['[01]', '[+1]', '[1.]', '[.5]', '[-]', '[1e]', '[NaN]', '[Infinity]', '[-Infinity]', '["\\ud800"]',
                 '["\\udc00"]', '["\\ud83d\\ude00"]', '["\x01"]', '["\\u0041"]', '[1,]', '{"a" 1}', 'tru', '[] []', '\ufeff[]']
    corpus += [{"label": "malformed", "text": t} for t in malformed]
    corpus += [{"label": "size", "text": '["' + "a" * 1048572 + '"]'}, {"label": "size", "text": '["' + "a" * 1048573 + '"]'}]
    corpus += [{"label": "count", "text": "[" + ",".join(["0"] * 249999) + "]"}, {"label": "count", "text": "[" + ",".join(["0"] * 250000) + "]"}]
    corpus += [{"label": "depth", "text": "[" * 64 + "0" + "]" * 64}, {"label": "depth", "text": "[" * 65 + "0" + "]" * 65}]
    return corpus


def reference_outcome(text):
    canonical, error_class = ref.canonicalize_bytes(text.encode("utf-8"))
    if canonical is None:
        return {"ok": False, "error": error_class}
    return {"ok": True, "canonical": canonical.decode("utf-8")}


def run_runner(command, env, texts):
    completed = subprocess.run(command, input=json.dumps(texts), capture_output=True, text=True, timeout=270, env=env)
    if completed.returncode != 0:
        raise RuntimeError(completed.stderr[-2000:])
    return json.loads(completed.stdout)


class EncodingAdmissionAndGrammar(unittest.TestCase):
    def test_byte_order_mark_rejected(self):
        self.assertEqual(ref.admit_bytes(b"\xef\xbb\xbf[]")[0], "ERR_ENCODING")

    def test_malformed_utf8_rejected(self):
        self.assertEqual(ref.admit_bytes(b'["\xff"]')[0], "ERR_ENCODING")
        self.assertEqual(ref.admit_bytes(b'["\xc0\xaf"]')[0], "ERR_ENCODING")

    def test_surrogate_code_point_encoding_rejected(self):
        self.assertEqual(ref.admit_bytes(b'["\xed\xa0\x80"]')[0], "ERR_ENCODING")

    def test_octet_limit_boundary(self):
        exact = ('["' + "a" * (ONE_MIB - 4) + '"]').encode("utf-8")
        self.assertEqual(len(exact), ONE_MIB)
        self.assertIsNone(ref.admit_bytes(exact)[0])
        self.assertEqual(ref.admit_bytes(exact + b"a")[0], "ERR_SIZE_LIMIT")

    def test_value_count_boundary(self):
        accept = ("[" + ",".join(["0"] * 249999) + "]").encode("utf-8")
        reject = ("[" + ",".join(["0"] * 250000) + "]").encode("utf-8")
        self.assertIsNone(ref.admit_bytes(accept)[0])
        self.assertEqual(ref.admit_bytes(reject)[0], "ERR_VALUE_LIMIT")

    def test_depth_boundary(self):
        self.assertIsNone(ref.admit_bytes(("[" * 64 + "0" + "]" * 64).encode())[0])
        self.assertEqual(ref.admit_bytes(("[" * 65 + "0" + "]" * 65).encode())[0], "ERR_DEPTH_LIMIT")

    def test_forbidden_member_names_at_any_depth(self):
        for text in ['{"x":{"constructor":{}}}', '{"a":[{"__proto__":null}]}', '{"prototype":"x"}']:
            self.assertEqual(ref.admit_bytes(text.encode())[0], "ERR_FORBIDDEN_KEY", text)
        self.assertIsNone(ref.admit_bytes(b'{"__proto_":1,"Constructor":1,"prototypes":1,"proto":1}')[0])

    def test_duplicate_names_rejected(self):
        self.assertEqual(ref.admit_bytes(b'{"a":1,"a":2}')[0], "ERR_DUPLICATE_KEY")

    def test_non_finite_literals_rejected(self):
        for token in ["NaN", "Infinity", "-Infinity", "1e400", "-1e400"]:
            self.assertIsNotNone(ref.admit_bytes(("[" + token + "]").encode())[0], token)

    def test_unsafe_integer_boundaries(self):
        self.assertEqual(canonical_number("9007199254740991")[0], "9007199254740991")
        self.assertEqual(canonical_number("9007199254740991.0")[0], "9007199254740991")
        self.assertEqual(canonical_number("9007199254740991.4")[0], "9007199254740991")
        self.assertEqual(canonical_number("9007199254740991.6")[1], "ERR_UNSAFE_INTEGER")
        self.assertEqual(canonical_number("9007199254740992")[1], "ERR_UNSAFE_INTEGER")
        self.assertEqual(canonical_number("9007199254740992.0")[1], "ERR_UNSAFE_INTEGER")

    def test_grammar_is_strict(self):
        for token in ["01", "+1", "1.", ".5", "-", "1e", "1e+", "0x10", "1_0"]:
            self.assertIsNotNone(ref.admit_bytes(("[" + token + "]").encode())[0], token)

    def test_control_characters_and_surrogate_escapes(self):
        self.assertEqual(ref.admit_bytes(('["' + "\x01" + '"]').encode())[0], "ERR_PARSE")
        self.assertIsNone(ref.admit_bytes(b'["\\u0001"]')[0])
        self.assertEqual(ref.admit_bytes(b'["\\ud800"]')[0], "ERR_UNPAIRED_SURROGATE")
        self.assertEqual(ref.admit_bytes(b'["\\udc00"]')[0], "ERR_UNPAIRED_SURROGATE")
        self.assertEqual(ref.canonicalize_text('["\\ud83d\\ude00"]')[0], '["\U0001F600"]'.encode("utf-8"))


class Binary64RoundingAndSubnormals(unittest.TestCase):
    def test_subnormal_and_boundary_canonical_forms(self):
        self.assertEqual(canonical_number("5e-324")[0], "5e-324")
        self.assertEqual(canonical_number("2.2250738585072009e-308")[0], "2.225073858507201e-308")
        self.assertEqual(canonical_number("2.2250738585072014e-308")[0], "2.2250738585072014e-308")
        self.assertEqual(canonical_number("1e-6")[0], "0.000001")
        self.assertEqual(canonical_number("1e-7")[0], "1e-7")

    def test_shortest_digits_agree_with_python_repr_on_random_binary64(self):
        rng = random.Random(7)
        mismatches = 0
        samples = random_finite_nonzero(rng, 4000)
        for value in samples:
            digits, _, _ = ref.shortest_digits(abs(value))
            if digits != repr_digits(abs(value)):
                mismatches += 1
        MEASUREMENTS["repr_agreement_random_binary64"] = {"samples": len(samples), "mismatches": mismatches}
        self.assertEqual(mismatches, 0)

    def test_subnormals_agree_with_python_repr(self):
        rng = random.Random(11)
        samples = random_subnormal_magnitudes(rng, 500)
        mismatches = sum(1 for value in samples if ref.shortest_digits(value)[0] != repr_digits(value))
        MEASUREMENTS["repr_agreement_subnormal"] = {"samples": len(samples), "mismatches": mismatches}
        self.assertEqual(mismatches, 0)

    def test_round_trip_of_canonical_form(self):
        rng = random.Random(13)
        for value in random_finite_nonzero(rng, 2000):
            if abs(value) > ref.MAX_SAFE_INTEGER:
                continue
            canonical, error_class = canonical_number(repr(value))
            self.assertIsNone(error_class)
            parsed = ref.admit_bytes(("[" + canonical + "]").encode())[1][0]
            self.assertEqual(parsed, value)

    def test_ties_round_to_even_neighbour(self):
        rng = random.Random(17)
        checked = 0
        for value in [v for v in random_finite_nonzero(rng, 2000) if 0 < v <= ref.MAX_SAFE_INTEGER / 2][:300]:
            successor = next_up(value)
            if successor == float("inf"):
                continue
            midpoint = (Fraction(value) + Fraction(successor)) / 2
            literal = exact_decimal(midpoint)
            self.assertEqual(Fraction(Decimal(literal)), midpoint)
            even = value if double_to_bits(value) % 2 == 0 else successor
            self.assertEqual(ref.admit_bytes(("[" + literal + "]").encode())[1][0], even)
            self.assertEqual(float(literal), even)
            checked += 1
        MEASUREMENTS["tie_cases_checked"] = checked
        self.assertGreater(checked, 250)


class CanonicalExpansionAndClosure(unittest.TestCase):
    def test_closure_counterexample_at_octet_limit(self):
        document = ("[" + ",".join(["1e15"] * 209715) + "]").encode("utf-8")
        self.assertEqual(len(document), ONE_MIB)
        error_class, value = ref.admit_bytes(document)
        self.assertIsNone(error_class)
        canonical = ref.canonical_value(value)
        self.assertEqual(len(canonical), 17 * 209715 + 1)
        self.assertGreater(len(canonical), ONE_MIB)
        MEASUREMENTS["closure_counterexample"] = {"input_bytes": len(document), "values": 209716, "canonical_bytes": len(canonical)}

    def test_expansion_bound_for_longer_tokens(self):
        rng = random.Random(19)
        worst = 0.0
        checked = 0
        while checked < 3000:
            length = rng.randint(7, 12)
            digits = str(rng.randint(1, 9)) + "".join(rng.choice("0123456789") for _ in range(length - 4))
            token = digits[: length - 3] + "e" + str(rng.randint(-99, 99))
            if len(token) < 7:
                continue
            canonical, error_class = canonical_number(token)
            if canonical is None:
                continue
            worst = max(worst, len(canonical) / len(token))
            checked += 1
        MEASUREMENTS["longer_token_worst_ratio"] = {"tokens": checked, "worst_ratio": round(worst, 4), "analytic_bound": round(25 / 7, 4)}
        self.assertLessEqual(worst, 25 / 7 + 1e-12)

    def test_closure_holds_below_quarter_octet_limit(self):
        rng = random.Random(23)
        tokens = ["1e15", "9e15", "-9e15", "0.5", "-3e14", "123.456", "1E15", "-0", "7", "1e-6", "2.5e-7"]
        worst_output = 0
        worst_ratio = 0.0
        for _ in range(12):
            items = []
            size = 2
            while size < 262144 - 16:
                token = rng.choice(tokens)
                items.append(token)
                size += len(token) + 1
            document = ("[" + ",".join(items) + "]").encode("utf-8")
            self.assertLessEqual(len(document), 262144)
            error_class, value = ref.admit_bytes(document)
            self.assertIsNone(error_class)
            canonical = ref.canonical_value(value).encode("utf-8")
            worst_output = max(worst_output, len(canonical))
            worst_ratio = max(worst_ratio, len(canonical) / len(document))
            self.assertLessEqual(len(canonical), ONE_MIB)
        MEASUREMENTS["below_quarter_limit_documents"] = {"documents": 12, "worst_output_bytes": worst_output, "worst_ratio": round(worst_ratio, 4)}


class CE1Correction(unittest.TestCase):
    def test_exact_integers_above_safe_range_are_rejected(self):
        self.assertEqual(ref.admit_bytes(b"[9007199254740992]")[0], "ERR_UNSAFE_INTEGER")
        self.assertEqual(ref.admit_bytes(b"[9007199254740993]")[0], "ERR_UNSAFE_INTEGER")

    def test_binary64_identifies_the_two_literals_without_violating_value_level_p3(self):
        collapsed = ref.decimal_to_binary64(False, 9007199254740993, 0)
        self.assertEqual(collapsed, ref.decimal_to_binary64(False, 9007199254740992, 0))
        self.assertEqual(ref.format_number(collapsed), "9007199254740992")
        MEASUREMENTS["ce1"] = {"both_literals_map_to": ref.format_number(collapsed)}


class OrderingUnicode(unittest.TestCase):
    def test_utf16_code_unit_order(self):
        names = ["\uFFFD", "\U0001F600", "\uE000", "\uFFFF", "a", "\u00e9", "\U00010000", "\uD7FF"]
        expected = ["a", "\u00e9", "\uD7FF", "\U00010000", "\U0001F600", "\uE000", "\uFFFD", "\uFFFF"]
        self.assertEqual(sorted(names, key=ref.utf16_units), expected)

    def test_prefix_sorts_first(self):
        self.assertEqual(sorted(["ab", "a"], key=ref.utf16_units), ["a", "ab"])


class StructuralInvariantsR5(unittest.TestCase):
    def test_duplicate_identifier_detected(self):
        self.assertIn("duplicate task identifier", ref.structural_violations([{"task_id": "a"}, {"task_id": "a"}]))

    def test_cycles_and_self_loops_detected(self):
        self.assertIn("dependency cycle", ref.structural_violations([{"task_id": "a", "dependencies": ["b"]}, {"task_id": "b", "dependencies": ["a"]}]))
        self.assertIn("dependency cycle", ref.structural_violations([{"task_id": "a", "dependencies": ["a"]}]))

    def test_acyclic_graph_accepted_and_dangling_edges_outside_r5(self):
        self.assertEqual(ref.structural_violations([{"task_id": "a", "dependencies": ["b"]}, {"task_id": "b", "dependencies": []}]), [])
        self.assertEqual(ref.structural_violations([{"task_id": "a", "dependencies": ["missing"]}]), [])


class IntegrityAndAuthenticity(unittest.TestCase):
    def make_package(self, objective="compile"):
        return {"package_id": "p1", "state": "sealed", "objective": objective, "ratio": 0.5,
                "integrity": {"algorithm": "sha256", "package_sha256": ""}, "tasks": [{"task_id": "t1", "dependencies": []}]}

    def seal(self, package):
        package["integrity"]["package_sha256"] = ref.package_digest(package)
        return package

    def verify(self, package):
        return ref.package_digest(package) == package["integrity"]["package_sha256"]

    def test_digest_invariant_under_member_order_and_negative_zero(self):
        base = self.make_package()
        base["ratio"] = 0.0
        first = self.seal(base)
        reordered = {"tasks": [{"dependencies": [], "task_id": "t1"}], "ratio": -0.0, "objective": "compile", "state": "sealed",
                     "package_id": "p1", "integrity": {"package_sha256": "", "algorithm": "sha256"}}
        self.assertEqual(ref.package_digest(reordered), first["integrity"]["package_sha256"])

    def test_tampering_without_resealing_is_detected(self):
        package = self.seal(self.make_package())
        package["objective"] = "forged"
        self.assertFalse(self.verify(package))

    def test_recomputed_digest_passes_verification_for_forged_content(self):
        package = self.seal(self.make_package())
        package["objective"] = "forged"
        self.seal(package)
        self.assertTrue(self.verify(package))
        MEASUREMENTS["forged_package_passes_integrity"] = True

    def test_digest_binds_all_members_except_itself(self):
        base = self.seal(self.make_package())
        changed = self.make_package()
        changed["integrity"]["algorithm"] = "other"
        self.assertNotEqual(ref.package_digest(changed), base["integrity"]["package_sha256"])


class DeterminismAndProperties(unittest.TestCase):
    def test_idempotence_and_round_trip(self):
        rng = random.Random(29)
        for value in random_finite_nonzero(rng, 300):
            if abs(value) > ref.MAX_SAFE_INTEGER:
                continue
            canonical = canonical_number(repr(value))[0]
            again = canonical_number(canonical)[0]
            self.assertEqual(canonical, again)

    def test_equal_canonical_text_iff_equal_value(self):
        rng = random.Random(31)
        values = [v for v in random_finite_nonzero(rng, 400) if abs(v) <= ref.MAX_SAFE_INTEGER]
        values += [0.0, -0.0, 1.0, 1.0 + 2.0 ** -52]
        by_text = {}
        for value in values:
            text = ref.canonical_value(value)
            by_text.setdefault(text, set()).add(value)
        for text, members in by_text.items():
            self.assertEqual(len({m for m in members}), 1 if text != "0" else 1, text)

    def test_repeatable_bytes(self):
        document = ("[" + ",".join(["0.1", "2.5e-7", "1e15"] * 200) + "]").encode()
        outputs = {ref.canonicalize_bytes(document)[0] for _ in range(20)}
        self.assertEqual(len(outputs), 1)


class CrossImplementation(unittest.TestCase):
    corpus = None
    p01 = None
    p02 = None

    @classmethod
    def setUpClass(cls):
        if not P01_JCS or not P02_SRC:
            raise unittest.SkipTest("P01_JCS and P02_SRC are required; BLOCKED")
        cls.corpus = build_corpus()
        texts = [item["text"] for item in cls.corpus]
        node_env = dict(os.environ, P01_JCS=P01_JCS)
        cls.p01 = run_runner(["node", str(HERE / "runners" / "p01_canonical_runner.mjs")], node_env, texts)
        py_env = dict(os.environ, P02_SRC=P02_SRC)
        cls.p02 = run_runner([sys.executable, "-B", str(HERE / "runners" / "p02_canonical_runner.py")], py_env, texts)

    def compare(self, observed):
        divergences = []
        for item, observation in zip(self.corpus, observed):
            expected = reference_outcome(item["text"])
            if expected["ok"] != observation["ok"] or (expected["ok"] and expected["canonical"] != observation["canonical"]):
                divergences.append({"label": item["label"], "expected": expected, "observed": observation, "category": CATEGORY_BY_CLASS.get(expected.get("error", ""), "other")})
        return divergences

    def test_p01_agrees_with_reference_on_full_corpus(self):
        divergences = self.compare(self.p01)
        MEASUREMENTS["cross_p01"] = {"cases": len(self.corpus), "divergences": len(divergences)}
        self.assertEqual(divergences, [], json.dumps(divergences[:5], ensure_ascii=False)[:2000])

    def test_p02_divergences_are_only_the_known_categories(self):
        divergences = self.compare(self.p02)
        categories = sorted({d["category"] for d in divergences})
        MEASUREMENTS["cross_p02"] = {"cases": len(self.corpus), "divergences": len(divergences), "categories": categories,
                                    "by_label": {label: sum(1 for d in divergences if d["label"] == label) for label in sorted({d["label"] for d in divergences})}}
        if P02_REMEDIATED:
            self.assertEqual(divergences, [])
        else:
            self.assertTrue(set(categories) <= {"C-1", "C-2", "C-3"}, categories)
            self.assertEqual(set(categories), {"C-1", "C-2", "C-3"})

    def test_closure_document_canonical_length_matches_across_implementations(self):
        document = ("[" + ",".join(["1e15"] * 209715) + "]")
        node_env = dict(os.environ, P01_JCS=P01_JCS)
        p01 = run_runner(["node", str(HERE / "runners" / "p01_canonical_runner.mjs")], node_env, [document])[0]
        py_env = dict(os.environ, P02_SRC=P02_SRC)
        p02 = run_runner([sys.executable, "-B", str(HERE / "runners" / "p02_canonical_runner.py")], py_env, [document])[0]
        MEASUREMENTS["closure_cross_implementation"] = {"p01_bytes": len(p01.get("canonical", "")), "p02_bytes": len(p02.get("canonical", "")), "p01_ok": p01["ok"], "p02_ok": p02["ok"]}
        self.assertTrue(p01["ok"] and p02["ok"])
        self.assertEqual(len(p01["canonical"]), 17 * 209715 + 1)
        self.assertEqual(len(p02["canonical"]), 17 * 209715 + 1)


def tearDownModule():
    (RESULTS / "verification_measurements.json").write_text(json.dumps(MEASUREMENTS, indent=2, ensure_ascii=False, sort_keys=True) + "\n", encoding="utf-8")


if __name__ == "__main__":
    unittest.main()
