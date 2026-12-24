import os
import random
import struct
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent.parent / "qualification" / "verification"))
import reference_canonicalizer as ref

sys.path.insert(0, os.environ["P02_SRC"])
from adaptive_harness import canonical as p02

try:
    from adaptive_harness import aqc as p02_aqc
    AQC_IMPORT_ERROR = None
except Exception as error:
    p02_aqc = None
    AQC_IMPORT_ERROR = repr(error)


class NumericRangeC1(unittest.TestCase):
    def pipeline(self, text):
        return p02.canonicalize(p02.parse_strict(text))

    def test_safe_boundary_accepted_with_canonical_text(self):
        cases = {"9007199254740991": "9007199254740991", "-9007199254740991": "-9007199254740991",
                 "9007199254740991.0": "9007199254740991", "9007199254740991.4": "9007199254740991"}
        for text, expected in cases.items():
            self.assertEqual(self.pipeline(text), expected, text)

    def test_above_boundary_rejected(self):
        for text in ["9007199254740992", "9007199254740992.0", "9007199254740991.6", "1e16", "1.0e16", "1e21", "-1e16",
                     "1.7976931348623157e308", "1e400"]:
            with self.assertRaises(ValueError, msg=text):
                self.pipeline(text)

    def test_canonicalize_rejects_out_of_range_values(self):
        for value in [9007199254740992.0, 1e16, float("inf")]:
            with self.assertRaises(ValueError, msg=repr(value)):
                p02.canonicalize(value)


class ForbiddenMemberNamesC2(unittest.TestCase):
    def test_forbidden_names_rejected_at_any_depth(self):
        for text in ['{"__proto__":1}', '{"x":{"constructor":{}}}', '{"prototype":"x"}', '{"a":[{"__proto__":null}]}']:
            with self.assertRaises(ValueError, msg=text):
                p02.parse_strict(text)

    def test_resembling_names_accepted(self):
        for text in ['{"__proto_":1}', '{"Constructor":1}', '{"prototypes":1}', '{"proto":1}']:
            p02.canonicalize(p02.parse_strict(text))
        self.assertEqual(p02.canonicalize(p02.parse_strict('{"prototypes":1,"proto":1}')), '{"proto":1,"prototypes":1}')

    def test_forbidden_word_as_value_accepted(self):
        self.assertEqual(p02.canonicalize(p02.parse_strict('{"x":"__proto__"}')), '{"x":"__proto__"}')

    def test_duplicate_names_still_rejected(self):
        with self.assertRaises(ValueError):
            p02.parse_strict('{"a":1,"a":2}')


class SizeAndValueLimitsC3(unittest.TestCase):
    def test_octet_limit_boundary_text_and_bytes(self):
        exact = '["' + "a" * (1048576 - 4) + '"]'
        self.assertEqual(len(exact.encode("utf-8")), 1048576)
        p02.parse_strict(exact)
        p02.parse_strict(exact.encode("utf-8"))
        over = '["' + "a" * (1048576 - 3) + '"]'
        self.assertEqual(len(over.encode("utf-8")), 1048577)
        with self.assertRaises(ValueError):
            p02.parse_strict(over)
        with self.assertRaises(ValueError):
            p02.parse_strict(over.encode("utf-8"))

    def test_value_count_boundary(self):
        p02.parse_strict("[" + ",".join(["0"] * 249999) + "]")
        with self.assertRaises(ValueError):
            p02.parse_strict("[" + ",".join(["0"] * 250000) + "]")

    def test_depth_limit_unchanged(self):
        p02.parse_strict("[" * 64 + "0" + "]" * 64)
        with self.assertRaises(ValueError):
            p02.parse_strict("[" * 65 + "0" + "]" * 65)


class CanonicalEncodingUnchangedForAdmittedInputs(unittest.TestCase):
    def test_admitted_inputs_match_reference_bytes(self):
        rng = random.Random(41)
        texts = []
        while len(texts) < 200:
            value = struct.unpack("<d", struct.pack("<Q", rng.getrandbits(64)))[0]
            if value == value and abs(value) <= ref.MAX_SAFE_INTEGER and value not in (float("inf"), float("-inf")):
                texts.append(repr(value))
        for _ in range(200):
            texts.append(str(rng.randint(10 ** 16, 10 ** 17 - 1)) + "e" + str(rng.randint(-20, 15)))
        checked = 0
        for text in texts:
            expected, error_class = ref.canonicalize_text("[" + text + "]")
            if expected is None:
                continue
            self.assertEqual(p02.canonicalize(p02.parse_strict("[" + text + "]")), expected.decode("utf-8"), text)
            checked += 1
        self.assertGreater(checked, 300)


class StructuralInvariantsC4(unittest.TestCase):
    def structural(self, tasks):
        self.assertIsNotNone(p02_aqc, "adaptive_harness.aqc import failed: " + str(AQC_IMPORT_ERROR))
        return p02_aqc._structural_violation(tasks)

    def test_duplicate_identifier_rejected(self):
        self.assertEqual(self.structural([{"task_id": "a", "dependencies": []}, {"task_id": "a", "dependencies": []}]), "duplicate task identifier")

    def test_cycle_and_self_loop_rejected(self):
        self.assertEqual(self.structural([{"task_id": "a", "dependencies": ["b"]}, {"task_id": "b", "dependencies": ["a"]}]), "dependency cycle")
        self.assertEqual(self.structural([{"task_id": "a", "dependencies": ["a"]}]), "dependency cycle")

    def test_acyclic_accepted_and_dangling_edge_outside_r5(self):
        self.assertIsNone(self.structural([{"task_id": "a", "dependencies": ["b"]}, {"task_id": "b", "dependencies": []}]))
        self.assertIsNone(self.structural([{"task_id": "a", "dependencies": ["missing"]}]))


if __name__ == "__main__":
    unittest.main()
