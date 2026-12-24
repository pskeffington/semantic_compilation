import itertools
import json
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import reference_canonicalizer as ref

DIGIT_CHARS = "0123456789"


def digit_strings(length):
    return ["".join(p) for p in itertools.product(DIGIT_CHARS, repeat=length)]


def build_parts(maximum_length):
    integers = {}
    for length in range(1, maximum_length + 1):
        if length == 1:
            integers[length] = list(DIGIT_CHARS)
        else:
            integers[length] = [lead + rest for lead in "123456789" for rest in digit_strings(length - 1)]
    fractions = {0: [""]}
    for digit_count in range(1, maximum_length):
        fractions.setdefault(digit_count + 1, []).extend("." + d for d in digit_strings(digit_count))
    exponents = {0: [""]}
    for digit_count in range(1, maximum_length):
        for marker in ("e", "E"):
            for sign in ("", "+", "-"):
                for d in digit_strings(digit_count):
                    text = marker + sign + d
                    exponents.setdefault(len(text), []).append(text)
    return integers, fractions, exponents


def enumerate_tokens(maximum_length):
    integers, fractions, exponents = build_parts(maximum_length)
    for sign in ("", "-"):
        for integer_length in range(1, maximum_length - len(sign) + 1):
            remaining = maximum_length - len(sign) - integer_length
            for integer in integers[integer_length]:
                for fraction_length in range(0, remaining + 1):
                    for fraction in fractions.get(fraction_length, []):
                        for exponent_length in range(0, remaining - fraction_length + 1):
                            for exponent in exponents.get(exponent_length, []):
                                yield sign + integer + fraction + exponent


def main(maximum_length):
    started = time.time()
    token_count = 0
    admitted = 0
    canonical_cache = {}
    best_ratio = 0.0
    witnesses = []
    max_canonical_length = 0
    for token in enumerate_tokens(maximum_length):
        token_count += 1
        error_class, value = ref.admit_bytes(("[" + token + "]").encode("utf-8"))
        if error_class is not None:
            continue
        admitted += 1
        key = value[0]
        if key not in canonical_cache:
            canonical_cache[key] = len(ref.canonical_value(value[0]))
        canonical_length = canonical_cache[key]
        ratio = canonical_length / len(token)
        max_canonical_length = max(max_canonical_length, canonical_length)
        if ratio > best_ratio + 1e-12:
            best_ratio = ratio
            witnesses = [token]
        elif abs(ratio - best_ratio) <= 1e-12 and len(witnesses) < 12 and token not in witnesses:
            witnesses.append(token)
    result = {
        "maximum_token_length": maximum_length,
        "tokens_enumerated": token_count,
        "tokens_admitted_as_single_number": admitted,
        "distinct_values": len(canonical_cache),
        "max_expansion_ratio": best_ratio,
        "witness_tokens": witnesses,
        "max_canonical_length": max_canonical_length,
        "seconds": round(time.time() - started, 2),
    }
    print(json.dumps(result, indent=2, ensure_ascii=False))
    (HERE / "results" / f"expansion_exhaustive_len{maximum_length}.json").write_text(json.dumps(result, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main(int(sys.argv[1]) if len(sys.argv) > 1 else 6)
