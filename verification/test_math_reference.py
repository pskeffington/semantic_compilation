import math
import unittest

from verification.math_reference import (
    MathValidationError,
    confusion_matrix_metrics,
    descriptive_stats,
    integer_add,
    integer_div,
    integer_mod,
    integer_mul,
    integer_sqrt,
    integer_sub,
    is_prime,
    mod_pow,
)


class TestMathReference(unittest.TestCase):
    def test_diagnostic_study_confusion_matrix(self) -> None:
        # 90 TP, 10 FN, 180 TN, 20 FP
        res = confusion_matrix_metrics(tp=90, fn=10, tn=180, fp=20)
        self.assertAlmostEqual(res["sensitivity"], 0.9, places=12)
        self.assertAlmostEqual(res["specificity"], 0.9, places=12)
        self.assertAlmostEqual(res["ppv"], 90 / 110, places=12)
        self.assertAlmostEqual(res["npv"], 180 / 190, places=12)
        self.assertAlmostEqual(res["accuracy"], 270 / 300, places=12)

    def test_confusion_matrix_undefined_zero_denominators(self) -> None:
        res = confusion_matrix_metrics(tp=0, fn=0, tn=0, fp=0)
        for k in ("sensitivity", "specificity", "ppv", "npv", "accuracy"):
            self.assertIsNone(res[k])

    def test_integer_arithmetic_and_primality(self) -> None:
        self.assertEqual(integer_add(7, 5), 12)
        self.assertEqual(integer_sub(7, 5), 2)
        self.assertEqual(integer_mul(7, 5), 35)
        self.assertEqual(integer_div(17, 5), 3)
        self.assertEqual(integer_mod(17, 5), 2)
        self.assertEqual(mod_pow(2, 10, 1000), 24)
        self.assertEqual(integer_sqrt(81), 9)
        self.assertEqual(integer_sqrt(80), 8)
        self.assertTrue(is_prime(97))
        self.assertFalse(is_prime(1))
        self.assertFalse(is_prime(91))

    def test_descriptive_stats(self) -> None:
        res = descriptive_stats([2, 4, 4, 4, 5, 5, 7, 9])
        self.assertEqual(res["count"], 8)
        self.assertAlmostEqual(res["mean"], 5.0)
        self.assertAlmostEqual(res["median"], 4.5)
        self.assertAlmostEqual(res["variance_population"], 4.0)
        self.assertAlmostEqual(res["stddev_population"], 2.0)

        empty = descriptive_stats([])
        self.assertEqual(empty["count"], 0)
        self.assertIsNone(empty["mean"])

    def test_invalid_inputs_raise(self) -> None:
        with self.assertRaises(MathValidationError):
            integer_div(1, 0)
        with self.assertRaises(MathValidationError):
            integer_sqrt(-1)
        with self.assertRaises(MathValidationError):
            mod_pow(2, -1, 5)
        with self.assertRaises(MathValidationError):
            descriptive_stats([1.0, math.nan])
        with self.assertRaises(MathValidationError):
            confusion_matrix_metrics(-1, 0, 0, 0)


if __name__ == "__main__":
    unittest.main()
