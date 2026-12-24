import hashlib
import json

MAX_SAFE_INTEGER = 9007199254740991
DEFAULT_DOCUMENT_LIMIT = 262144
ESCAPES = {'"': '\\"', "\\": "\\\\", "\b": "\\b", "\t": "\\t", "\n": "\\n", "\f": "\\f", "\r": "\\r"}


class Rejection(Exception):
    def __init__(self, code: str, detail: str = "") -> None:
        super().__init__(code)
        self.code = code
        self.detail = str(detail)


def _reject_duplicate_members(pairs: list) -> dict:
    members: dict = {}
    for key, value in pairs:
        if key in members:
            raise Rejection("DUPLICATE_KEY", key)
        members[key] = value
    return members


def _reject_non_finite(name: str) -> None:
    raise Rejection("NON_FINITE_NUMBER", name)


def parse_document(data: bytes, limit: int = DEFAULT_DOCUMENT_LIMIT) -> object:
    if len(data) > limit:
        raise Rejection("LIMIT_EXCEEDED", "document bytes")
    try:
        text = data.decode("utf-8")
    except UnicodeDecodeError as error:
        raise Rejection("INVALID_ENCODING", str(error)) from error
    try:
        return json.loads(text, object_pairs_hook=_reject_duplicate_members, parse_constant=_reject_non_finite)
    except RecursionError as error:
        raise Rejection("LIMIT_EXCEEDED", "nesting depth") from error
    except ValueError as error:
        raise Rejection("INVALID_JSON", str(error)) from error


def _utf16_sort_key(key: str) -> bytes:
    try:
        return key.encode("utf-16-be")
    except UnicodeEncodeError as error:
        raise Rejection("INVALID_STRING", "unpaired surrogate") from error


def canonical_string(text: str) -> str:
    try:
        text.encode("utf-8")
    except UnicodeEncodeError as error:
        raise Rejection("INVALID_STRING", "unpaired surrogate") from error
    pieces = ['"']
    for character in text:
        if character in ESCAPES:
            pieces.append(ESCAPES[character])
        elif ord(character) < 0x20:
            pieces.append("\\u%04x" % ord(character))
        else:
            pieces.append(character)
    pieces.append('"')
    return "".join(pieces)


def canonical_text(value: object) -> str:
    if value is None:
        return "null"
    if value is True:
        return "true"
    if value is False:
        return "false"
    if type(value) is int:
        if abs(value) > MAX_SAFE_INTEGER:
            raise Rejection("LIMIT_EXCEEDED", "integer outside safe range")
        return str(value)
    if type(value) is str:
        return canonical_string(value)
    if type(value) is list:
        return "[" + ",".join(canonical_text(item) for item in value) + "]"
    if type(value) is dict:
        if not all(type(key) is str for key in value):
            raise Rejection("NON_CANONICAL_VALUE", "object keys must be strings")
        ordered = sorted(value, key=_utf16_sort_key)
        return "{" + ",".join(canonical_string(key) + ":" + canonical_text(value[key]) for key in ordered) + "}"
    raise Rejection("NON_CANONICAL_VALUE", type(value).__name__)


def digest_of(value: object) -> str:
    return hashlib.sha256(canonical_text(value).encode("utf-8")).hexdigest()


def dump_canonical(value: object) -> bytes:
    return (canonical_text(value) + "\n").encode("utf-8")
