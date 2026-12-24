"""
Independent mathematical reference implementation (C04).
Kept separate from P01 compiler; preserves P02 execution and P03 verification boundaries.
"""
from __future__ import annotations

import math
from typing import Any, Dict, List, Optional, Sequence


class MathValidationError(ValueError):
    """Raised on invalid numerical inputs or undefined mathematical operations."""


def _require_int(value: Any, name: str) -> int:
    if isinstance(value, bool) or not isinstance(value, int):
        raise MathValidationError(f"{name} must be an integer, got {type(value).__name__}")
    return value


def _require_nonneg_int(value: Any, name: str) -> int:
    v = _require_int(value, name)
    if v < 0:
        raise MathValidationError(f"{name} must be >= 0, got {v}")
    return v


def _require_finite_number(value: Any, name: str) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise MathValidationError(f"{name} must be a finite number, got {type(value).__name__}")
    f = float(value)
    if not math.isfinite(f):
        raise MathValidationError(f"{name} must be finite, got {value}")
    return f


def integer_add(a: int, b: int) -> int:
    return _require_int(a, "a") + _require_int(b, "b")


def integer_sub(a: int, b: int) -> int:
    return _require_int(a, "a") - _require_int(b, "b")


def integer_mul(a: int, b: int) -> int:
    return _require_int(a, "a") * _require_int(b, "b")


def integer_div(a: int, b: int) -> int:
    a_i, b_i = _require_int(a, "a"), _require_int(b, "b")
    if b_i == 0:
        raise MathValidationError("division by zero is undefined")
    return a_i // b_i


def integer_mod(a: int, m: int) -> int:
    a_i, m_i = _require_int(a, "a"), _require_int(m, "m")
    if m_i <= 0:
        raise MathValidationError("modulus must be > 0")
    return a_i % m_i


def mod_pow(base: int, exp: int, mod: int) -> int:
    b_i, e_i, m_i = _require_int(base, "base"), _require_int(exp, "exp"), _require_int(mod, "mod")
    if e_i < 0:
        raise MathValidationError("exponent must be >= 0")
    if m_i <= 0:
        raise MathValidationError("modulus must be > 0")
    return pow(b_i, e_i, m_i)


def is_prime(n: int) -> bool:
    n_i = _require_int(n, "n")
    if n_i < 2:
        return False
    if n_i in (2, 3):
        return True
    if n_i % 2 == 0 or n_i % 3 == 0:
        return False
    limit = math.isqrt(n_i)
    k = 5
    while k <= limit:
        if n_i % k == 0 or n_i % (k + 2) == 0:
            return False
        k += 6
    return True


def integer_sqrt(n: int) -> int:
    n_i = _require_int(n, "n")
    if n_i < 0:
        raise MathValidationError("integer square root of negative number is undefined")
    return math.isqrt(n_i)


def confusion_matrix_metrics(tp: int, fn: int, tn: int, fp: int) -> Dict[str, Optional[float]]:
    tp_i = _require_nonneg_int(tp, "tp")
    fn_i = _require_nonneg_int(fn, "fn")
    tn_i = _require_nonneg_int(tn, "tn")
    fp_i = _require_nonneg_int(fp, "fp")

    total = tp_i + fn_i + tn_i + fp_i
    return {
        "sensitivity": tp_i / (tp_i + fn_i) if (tp_i + fn_i) > 0 else None,
        "specificity": tn_i / (tn_i + fp_i) if (tn_i + fp_i) > 0 else None,
        "ppv": tp_i / (tp_i + fp_i) if (tp_i + fp_i) > 0 else None,
        "npv": tn_i / (tn_i + fn_i) if (tn_i + fn_i) > 0 else None,
        "accuracy": (tp_i + tn_i) / total if total > 0 else None,
    }


def descriptive_stats(values: Sequence[float]) -> Dict[str, Optional[float]]:
    if not isinstance(values, (list, tuple)):
        raise MathValidationError("values must be a sequence")
    nums: List[float] = [_require_finite_number(v, f"values[{i}]") for i, v in enumerate(values)]
    n = len(nums)
    if n == 0:
        return {
            "count": 0,
            "mean": None,
            "median": None,
            "variance_population": None,
            "variance_sample": None,
            "stddev_population": None,
            "stddev_sample": None,
        }
    mean = sum(nums) / n
    sorted_nums = sorted(nums)
    mid = n // 2
    median = sorted_nums[mid] if n % 2 == 1 else (sorted_nums[mid - 1] + sorted_nums[mid]) / 2.0
    sq_diffs = sum((x - mean) ** 2 for x in nums)
    var_pop = sq_diffs / n
    var_samp = sq_diffs / (n - 1) if n >= 2 else None
    return {
        "count": n,
        "mean": mean,
        "median": median,
        "variance_population": var_pop,
        "variance_sample": var_samp,
        "stddev_population": math.sqrt(var_pop),
        "stddev_sample": math.sqrt(var_samp) if var_samp is not None else None,
    }
