import hashlib
import sys
from fractions import Fraction
from functools import lru_cache

if hasattr(sys, "set_int_max_str_digits"):
    sys.set_int_max_str_digits(0)

MAX_SAFE_INTEGER = 9007199254740991
MAX_INPUT_BYTES = 1048576
MAX_DEPTH = 64
MAX_VALUE_COUNT = 250000
FORBIDDEN_NAMES = frozenset({"__proto__", "constructor", "prototype"})
UTF8_BOM = b"\xef\xbb\xbf"
DIGITS = "0123456789"
HEX_DIGITS = "0123456789abcdefABCDEF"
JSON_WHITESPACE = " \t\n\r"
SIMPLE_ESCAPES = {'"': '"', "\\": "\\", "/": "/", "b": "\b", "f": "\f", "n": "\n", "r": "\r", "t": "\t"}
OUTPUT_ESCAPES = {'"': '\\"', "\\": "\\\\", "\b": "\\b", "\t": "\\t", "\n": "\\n", "\f": "\\f", "\r": "\\r"}
INFINITY = float("inf")


class Reject(Exception):
    def __init__(self, error_class, detail=""):
        super().__init__(error_class + (": " + detail if detail else ""))
        self.error_class = error_class


def decimal_to_binary64(negative, digits, exponent):
    if digits == 0:
        return -0.0 if negative else 0.0
    magnitude = len(str(digits)) + exponent
    if magnitude > 310:
        value = INFINITY
    elif magnitude < -330:
        value = 0.0
    else:
        try:
            value = float(Fraction(digits) * Fraction(10) ** exponent)
        except OverflowError:
            value = INFINITY
    return -value if negative else value


class Parser:
    def __init__(self, text):
        self.text = text
        self.index = 0
        self.count = 0

    def fail(self, error_class, detail=""):
        raise Reject(error_class, detail)

    def skip_whitespace(self):
        while self.index < len(self.text) and self.text[self.index] in JSON_WHITESPACE:
            self.index += 1

    def parse_document(self):
        self.skip_whitespace()
        value = self.parse_value(0)
        self.skip_whitespace()
        if self.index != len(self.text):
            self.fail("ERR_PARSE", "trailing characters")
        return value

    def parse_value(self, depth):
        if depth > MAX_DEPTH:
            self.fail("ERR_DEPTH_LIMIT")
        self.count += 1
        if self.count > MAX_VALUE_COUNT:
            self.fail("ERR_VALUE_LIMIT")
        if self.index >= len(self.text):
            self.fail("ERR_PARSE", "unexpected end of text")
        text, index = self.text, self.index
        if text[index] == "{":
            return self.parse_object(depth)
        if text[index] == "[":
            return self.parse_array(depth)
        if text[index] == '"':
            return self.parse_string()
        if text.startswith("true", index):
            self.index += 4
            return True
        if text.startswith("false", index):
            self.index += 5
            return False
        if text.startswith("null", index):
            self.index += 4
            return None
        if text.startswith(("NaN", "Infinity", "-Infinity"), index):
            self.fail("ERR_NON_FINITE")
        if text[index] == "-" or text[index] in DIGITS:
            return self.parse_number()
        self.fail("ERR_PARSE", "unexpected character")

    def parse_object(self, depth):
        result = {}
        self.index += 1
        self.skip_whitespace()
        if self.index < len(self.text) and self.text[self.index] == "}":
            self.index += 1
            return result
        while True:
            self.skip_whitespace()
            if self.index >= len(self.text) or self.text[self.index] != '"':
                self.fail("ERR_PARSE", "expected member name")
            name = self.parse_string()
            if name in result:
                self.fail("ERR_DUPLICATE_KEY")
            if name in FORBIDDEN_NAMES:
                self.fail("ERR_FORBIDDEN_KEY")
            self.skip_whitespace()
            if self.index >= len(self.text) or self.text[self.index] != ":":
                self.fail("ERR_PARSE", "expected colon")
            self.index += 1
            self.skip_whitespace()
            result[name] = self.parse_value(depth + 1)
            self.skip_whitespace()
            if self.index >= len(self.text):
                self.fail("ERR_PARSE", "unterminated object")
            if self.text[self.index] == ",":
                self.index += 1
                continue
            if self.text[self.index] == "}":
                self.index += 1
                return result
            self.fail("ERR_PARSE", "expected comma or closing brace")

    def parse_array(self, depth):
        result = []
        self.index += 1
        self.skip_whitespace()
        if self.index < len(self.text) and self.text[self.index] == "]":
            self.index += 1
            return result
        while True:
            self.skip_whitespace()
            result.append(self.parse_value(depth + 1))
            self.skip_whitespace()
            if self.index >= len(self.text):
                self.fail("ERR_PARSE", "unterminated array")
            if self.text[self.index] == ",":
                self.index += 1
                continue
            if self.text[self.index] == "]":
                self.index += 1
                return result
            self.fail("ERR_PARSE", "expected comma or closing bracket")

    def hex4(self, start):
        digits = self.text[start:start + 4]
        if len(digits) != 4 or any(character not in HEX_DIGITS for character in digits):
            self.fail("ERR_PARSE", "invalid unicode escape")
        return int(digits, 16)

    def parse_string(self):
        text = self.text
        index = self.index + 1
        pieces = []
        while True:
            if index >= len(text):
                self.fail("ERR_PARSE", "unterminated string")
            character = text[index]
            if character == '"':
                index += 1
                break
            if ord(character) < 0x20:
                self.fail("ERR_PARSE", "raw control character")
            if character != "\\":
                pieces.append(character)
                index += 1
                continue
            if index + 1 >= len(text):
                self.fail("ERR_PARSE", "dangling escape")
            escape = text[index + 1]
            if escape in SIMPLE_ESCAPES:
                pieces.append(SIMPLE_ESCAPES[escape])
                index += 2
                continue
            if escape != "u":
                self.fail("ERR_PARSE", "invalid escape")
            code = self.hex4(index + 2)
            index += 6
            if 0xDC00 <= code <= 0xDFFF:
                self.fail("ERR_UNPAIRED_SURROGATE")
            if 0xD800 <= code <= 0xDBFF:
                if not text.startswith("\\u", index):
                    self.fail("ERR_UNPAIRED_SURROGATE")
                low = self.hex4(index + 2)
                if not 0xDC00 <= low <= 0xDFFF:
                    self.fail("ERR_UNPAIRED_SURROGATE")
                code = 0x10000 + ((code - 0xD800) << 10) + (low - 0xDC00)
                index += 6
            pieces.append(chr(code))
        self.index = index
        return "".join(pieces)

    def parse_number(self):
        text = self.text
        index = self.index
        negative = text[index] == "-"
        if negative:
            index += 1
        if index < len(text) and text[index] == "0":
            integer_digits = "0"
            index += 1
        elif index < len(text) and text[index] in "123456789":
            end = index
            while end < len(text) and text[end] in DIGITS:
                end += 1
            integer_digits = text[index:end]
            index = end
        else:
            self.fail("ERR_PARSE", "invalid number")
        fraction_digits = ""
        if index < len(text) and text[index] == ".":
            end = index + 1
            while end < len(text) and text[end] in DIGITS:
                end += 1
            if end == index + 1:
                self.fail("ERR_PARSE", "digits required after decimal point")
            fraction_digits = text[index + 1:end]
            index = end
        exponent = 0
        if index < len(text) and text[index] in "eE":
            index += 1
            sign = 1
            if index < len(text) and text[index] in "+-":
                sign = -1 if text[index] == "-" else 1
                index += 1
            end = index
            while end < len(text) and text[end] in DIGITS:
                end += 1
            if end == index:
                self.fail("ERR_PARSE", "digits required in exponent")
            exponent = sign * int(text[index:end])
            index = end
        self.index = index
        value = decimal_to_binary64(negative, int(integer_digits + fraction_digits), exponent - len(fraction_digits))
        if value in (INFINITY, -INFINITY):
            self.fail("ERR_NON_FINITE")
        if abs(value) > MAX_SAFE_INTEGER:
            self.fail("ERR_UNSAFE_INTEGER")
        return value


def admit_bytes(data):
    if data.startswith(UTF8_BOM):
        return "ERR_ENCODING", None
    try:
        text = data.decode("utf-8")
    except UnicodeDecodeError:
        return "ERR_ENCODING", None
    if len(data) > MAX_INPUT_BYTES:
        return "ERR_SIZE_LIMIT", None
    if text.startswith("\ufeff"):
        return "ERR_ENCODING", None
    try:
        return None, Parser(text).parse_document()
    except Reject as rejection:
        return rejection.error_class, None


def binary64_of(rational):
    try:
        return float(rational)
    except OverflowError:
        return INFINITY


@lru_cache(maxsize=None)
def shortest_digits(magnitude):
    rational = Fraction(magnitude)
    upper = len(str(rational.numerator)) - len(str(rational.denominator))
    while Fraction(10) ** (upper - 1) > rational:
        upper -= 1
    while Fraction(10) ** upper <= rational:
        upper += 1
    for digit_count in range(1, 18):
        best = None
        for position in (upper - 1, upper, upper + 1):
            scale = Fraction(10) ** (position - digit_count)
            quotient = rational / scale
            lower = quotient.numerator // quotient.denominator
            for candidate in (lower, lower + 1):
                if not 10 ** (digit_count - 1) <= candidate < 10 ** digit_count:
                    continue
                represented = candidate * scale
                if binary64_of(represented) != magnitude:
                    continue
                key = (abs(represented - rational), candidate % 2)
                if best is None or key < best[0]:
                    best = (key, candidate, position)
        if best is not None:
            return str(best[1]), digit_count, best[2]
    raise ArithmeticError("no decimal representation found")


def format_number(value):
    if value == 0:
        return "0"
    digits, digit_count, position = shortest_digits(abs(value))
    if digit_count <= position <= 21:
        body = digits + "0" * (position - digit_count)
    elif 0 < position <= 21:
        body = digits[:position] + "." + digits[position:]
    elif -6 < position <= 0:
        body = "0." + "0" * (-position) + digits
    else:
        exponent = position - 1
        mantissa = digits[0] + ("." + digits[1:] if digit_count > 1 else "")
        body = mantissa + "e" + ("+" if exponent >= 0 else "-") + str(abs(exponent))
    return "-" + body if value < 0 else body


def format_string(text):
    pieces = ['"']
    for character in text:
        code = ord(character)
        if 0xD800 <= code <= 0xDFFF:
            raise ValueError("lone surrogate is outside the scalar domain")
        if character in OUTPUT_ESCAPES:
            pieces.append(OUTPUT_ESCAPES[character])
        elif code < 0x20:
            pieces.append("\\u%04x" % code)
        else:
            pieces.append(character)
    pieces.append('"')
    return "".join(pieces)


def utf16_units(name):
    units = []
    for character in name:
        code = ord(character)
        if code >= 0x10000:
            code -= 0x10000
            units.append(0xD800 + (code >> 10))
            units.append(0xDC00 + (code & 0x3FF))
        else:
            units.append(code)
    return units


def canonical_value(value):
    if value is None:
        return "null"
    if value is True:
        return "true"
    if value is False:
        return "false"
    if isinstance(value, float):
        if value != value or value in (INFINITY, -INFINITY) or abs(value) > MAX_SAFE_INTEGER:
            raise ValueError("number is outside the admitted domain")
        return format_number(value)
    if isinstance(value, str):
        return format_string(value)
    if isinstance(value, list):
        return "[" + ",".join([canonical_value(item) for item in value]) + "]"
    if isinstance(value, dict):
        names = sorted(value, key=utf16_units)
        return "{" + ",".join([format_string(name) + ":" + canonical_value(value[name]) for name in names]) + "}"
    raise TypeError("unsupported value type " + type(value).__name__)


def canonicalize_bytes(data):
    error_class, value = admit_bytes(data)
    if error_class is not None:
        return None, error_class
    return canonical_value(value).encode("utf-8"), None


def canonicalize_text(text):
    return canonicalize_bytes(text.encode("utf-8"))


def package_digest(package):
    integrity = {name: item for name, item in package["integrity"].items() if name != "package_sha256"}
    stripped = dict(package)
    stripped["integrity"] = integrity
    return hashlib.sha256(canonical_value(stripped).encode("utf-8")).hexdigest()


def has_dependency_cycle(graph):
    state = {}
    for start in graph:
        if state.get(start) == 2:
            continue
        state[start] = 1
        stack = [(start, iter(graph.get(start, [])))]
        while stack:
            node, children = stack[-1]
            advanced = False
            for child in children:
                status = state.get(child, 0)
                if status == 1:
                    return True
                if status == 0:
                    state[child] = 1
                    stack.append((child, iter(graph.get(child, []))))
                    advanced = True
                    break
            if not advanced:
                state[node] = 2
                stack.pop()
    return False


def structural_violations(tasks):
    identifiers = [task["task_id"] for task in tasks]
    violations = []
    if len(set(identifiers)) != len(identifiers):
        violations.append("duplicate task identifier")
    graph = {task["task_id"]: task.get("dependencies", []) for task in tasks}
    if has_dependency_cycle(graph):
        violations.append("dependency cycle")
    return violations
