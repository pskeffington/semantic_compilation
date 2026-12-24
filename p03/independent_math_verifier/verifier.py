import math
import os
import re

from independent_math_verifier.codec import MAX_SAFE_INTEGER, Rejection, canonical_text, digest_of, parse_document

CONTRACT = "aqc-math-confusion/1.0.0"
SOURCE_SCHEMA = "semantic-compilation.math-source-record/1"
SPEC_SCHEMA = "semantic-compilation.math-spec/1"
REPORT_SCHEMA = "semantic-compilation.math-report/1"
REGISTRY_SCHEMA = "semantic-compilation.math-registry/1"
CLAIMS_SCHEMA = "semantic-compilation.math-claims/1"
RECORD_SCHEMA = "semantic-compilation.math-verification/1"
CLAIM_RECORD_SCHEMA = "semantic-compilation.math-claim-verification/1"
VERIFIER = {"name": "independent-math-verifier", "version": "0.1.0"}
REGISTRY_PATH = os.path.normpath(
    os.path.join(os.path.dirname(os.path.abspath(__file__)), os.pardir, os.pardir, "contracts", "confusion-registry.v1.json")
)
VERIFIED_EXACT = "VERIFIED_EXACT"
VERIFIED_UNDEFINED = "VERIFIED_UNDEFINED"
VERIFIED_APPROXIMATION = "VERIFIED_APPROXIMATION"
FAILED = "FAILED"
BLOCKED_UPSTREAM = "BLOCKED_UPSTREAM"
PASSING = frozenset({VERIFIED_EXACT, VERIFIED_UNDEFINED})
SOURCE_MEMBERS = frozenset({"schema", "specification_id", "source_id", "cells", "requested_metrics", "declared_marginals", "operand_declarations", "decimal_policy"})
SPEC_MEMBERS = frozenset({"schema", "contract", "registry_digest", "specification_id", "source", "inputs", "operations", "requested_metrics", "decimal_policy"})
REPORT_MEMBERS = frozenset({"schema", "contract", "registry_digest", "spec_digest", "specification_id", "executor", "values", "results", "limits_observed"})
VALUE_MEMBERS = frozenset({"operation_id", "operand_type", "value"})
RESULT_MEMBERS = frozenset({"operation_id", "metric", "formula_id", "rendering", "operands", "status", "value", "undefined_reason", "undefined_operand", "decimal"})
OPERAND_MEMBERS = frozenset({"numerator", "denominator"})
DECIMAL_MEMBERS = frozenset({"text", "places", "rounding", "unit"})
POLICY_MEMBERS = frozenset({"rounding", "places", "unit"})
CLAIMS_MEMBERS = frozenset({"schema", "claims"})
DECIMAL_CLAIM_MEMBERS = frozenset({"metric", "decimal", "places", "unit", "rounding"})
EXACT_CLAIM_MEMBERS = frozenset({"metric", "numerator", "denominator"})
UNDEFINED_CLAIM_MEMBERS = frozenset({"metric", "undefined"})
CELL_TYPE_BY_NAME = {"TP": "TRUE_POSITIVE", "FN": "FALSE_NEGATIVE", "TN": "TRUE_NEGATIVE", "FP": "FALSE_POSITIVE"}
CELL_NAME_BY_TYPE = {operand_type: name for name, operand_type in CELL_TYPE_BY_NAME.items()}
TEXTBOOK_SUMS = {
    "ACTUAL_POSITIVE": ("TP", "FN"),
    "ACTUAL_NEGATIVE": ("TN", "FP"),
    "PREDICTED_POSITIVE": ("TP", "FP"),
    "PREDICTED_NEGATIVE": ("TN", "FN"),
    "CORRECT": ("TP", "TN"),
    "TOTAL": ("TP", "FN", "TN", "FP"),
}
TEXTBOOK_RATIOS = {
    "SENSITIVITY": ("TRUE_POSITIVE", "ACTUAL_POSITIVE"),
    "SPECIFICITY": ("TRUE_NEGATIVE", "ACTUAL_NEGATIVE"),
    "PPV": ("TRUE_POSITIVE", "PREDICTED_POSITIVE"),
    "NPV": ("TRUE_NEGATIVE", "PREDICTED_NEGATIVE"),
    "ACCURACY": ("CORRECT", "TOTAL"),
}


def digest_or_none(value: object) -> object:
    try:
        return digest_of(value)
    except Rejection:
        return None


def load_registry(path: str = REGISTRY_PATH) -> dict:
    with open(path, "rb") as handle:
        registry = parse_document(handle.read())
    if type(registry) is not dict or registry.get("schema") != REGISTRY_SCHEMA:
        raise Rejection("REGISTRY_MISMATCH", "schema")
    return registry


def require_members(entry: object, expected: frozenset, code: str) -> None:
    if type(entry) is not dict or frozenset(entry) != expected:
        raise Rejection(code, "member set")


def operation_id_of(operand_type: str) -> str:
    if operand_type in CELL_NAME_BY_TYPE:
        return "in." + CELL_NAME_BY_TYPE[operand_type]
    return "sum." + operand_type


def expected_operand(operand_type: str, cells: dict) -> int:
    if operand_type in CELL_NAME_BY_TYPE:
        return cells[CELL_NAME_BY_TYPE[operand_type]]
    return sum(cells[name] for name in TEXTBOOK_SUMS[operand_type])


def expected_ratio(metric: str, cells: dict) -> object:
    numerator_type, denominator_type = TEXTBOOK_RATIOS[metric]
    numerator = expected_operand(numerator_type, cells)
    denominator = expected_operand(denominator_type, cells)
    if denominator == 0:
        return None
    divisor = math.gcd(numerator, denominator)
    return (numerator // divisor, denominator // divisor)


def check_registry(registry: dict) -> None:
    if registry.get("contract") != CONTRACT:
        raise Rejection("REGISTRY_MISMATCH", "contract")
    cells = {cell["name"]: cell["operand_type"] for cell in registry["cells"]}
    if cells != CELL_TYPE_BY_NAME:
        raise Rejection("REGISTRY_TEXTBOOK_MISMATCH", "cells")
    sums = {formula["output_type"]: formula for formula in registry["formulas"] if formula["kind"] == "SUM"}
    ratios = {formula["metric"]: formula for formula in registry["formulas"] if formula["kind"] == "RATIO"}
    if set(sums) != set(TEXTBOOK_SUMS) or set(ratios) != set(TEXTBOOK_RATIOS):
        raise Rejection("REGISTRY_TEXTBOOK_MISMATCH", "formula set")
    for output_type, names in TEXTBOOK_SUMS.items():
        if sorted(sums[output_type]["arguments"]) != sorted(CELL_TYPE_BY_NAME[name] for name in names):
            raise Rejection("REGISTRY_TEXTBOOK_MISMATCH", output_type)
    for metric, (numerator_type, denominator_type) in TEXTBOOK_RATIOS.items():
        formula = ratios[metric]
        if formula["numerator_type"] != numerator_type or formula["denominator_type"] != denominator_type:
            raise Rejection("REGISTRY_TEXTBOOK_MISMATCH", metric)


def validate_policy(raw: object, registry: dict) -> object:
    if raw is None:
        return None
    if type(raw) is not dict or frozenset(raw) != POLICY_MEMBERS:
        raise Rejection("MALFORMED_SOURCE", "decimal_policy members")
    places = raw["places"]
    if type(places) is not int or not 0 <= places <= registry["limits"]["max_decimal_places"]:
        raise Rejection("MALFORMED_SOURCE", "decimal places")
    if type(raw["rounding"]) is not str or raw["rounding"] not in registry["rounding_policies"]:
        raise Rejection("MALFORMED_SOURCE", "rounding")
    if type(raw["unit"]) is not str or raw["unit"] not in registry["units"]:
        raise Rejection("MALFORMED_SOURCE", "unit")
    return {"rounding": raw["rounding"], "places": places, "unit": raw["unit"]}


def validate_source(source: object, registry: dict) -> tuple:
    require_members(source, SOURCE_MEMBERS, "MALFORMED_SOURCE")
    if source["schema"] != SOURCE_SCHEMA:
        raise Rejection("MALFORMED_SOURCE", "schema")
    raw_cells = source["cells"]
    if type(raw_cells) is not dict or set(raw_cells) != set(CELL_TYPE_BY_NAME):
        raise Rejection("MALFORMED_SOURCE", "cells")
    limit = registry["limits"]["max_input_value"]
    cells = {}
    for name in CELL_TYPE_BY_NAME:
        value = raw_cells[name]
        if type(value) is not int or not 0 <= value <= min(limit, MAX_SAFE_INTEGER):
            raise Rejection("MALFORMED_SOURCE", name)
        cells[name] = value
    requested = source["requested_metrics"]
    if type(requested) is not list or not requested or any(type(item) is not str for item in requested):
        raise Rejection("MALFORMED_SOURCE", "requested_metrics")
    if requested != sorted(set(requested)) or any(item not in TEXTBOOK_RATIOS for item in requested):
        raise Rejection("MALFORMED_SOURCE", "requested_metrics order or membership")
    policy = validate_policy(source["decimal_policy"], registry)
    declared = source["declared_marginals"]
    if type(declared) is not dict:
        raise Rejection("MALFORMED_SOURCE", "declared_marginals")
    for name, value in declared.items():
        if name not in TEXTBOOK_SUMS:
            raise Rejection("UNKNOWN_OPERAND_TYPE", name)
        if value != expected_operand(name, cells):
            raise Rejection("CONTRADICTORY_BINDING", name)
    declarations = source["operand_declarations"]
    if type(declarations) is not list:
        raise Rejection("MALFORMED_SOURCE", "operand_declarations")
    for entry in declarations:
        require_members(entry, frozenset({"metric", "numerator", "denominator"}), "MALFORMED_SOURCE")
        if entry["metric"] not in TEXTBOOK_RATIOS:
            raise Rejection("MALFORMED_SOURCE", "declaration metric")
        numerator_type, denominator_type = TEXTBOOK_RATIOS[entry["metric"]]
        if entry["numerator"] != numerator_type:
            raise Rejection("NUMERATOR_SUBSTITUTION", entry["metric"])
        if entry["denominator"] != denominator_type:
            raise Rejection("DENOMINATOR_SUBSTITUTION", entry["metric"])
    return cells, requested, policy


def expected_specification(source: dict, registry: dict) -> dict:
    cells, requested = source["cells"], source["requested_metrics"]
    needed = {operand for metric in requested for operand in TEXTBOOK_RATIOS[metric] if operand in TEXTBOOK_SUMS}
    inputs = [
        {"operation_id": "in." + cell["name"], "operand_type": cell["operand_type"], "value": cells[cell["name"]]}
        for cell in registry["cells"]
    ]
    operations = []
    for formula in registry["formulas"]:
        if formula["kind"] == "SUM" and formula["output_type"] in needed:
            operations.append({
                "operation_id": operation_id_of(formula["output_type"]),
                "formula_id": formula["formula_id"],
                "operand_type": formula["output_type"],
                "arguments": [operation_id_of(argument) for argument in formula["arguments"]],
            })
    ratio_formulas = {formula["metric"]: formula for formula in registry["formulas"] if formula["kind"] == "RATIO"}
    for metric in requested:
        numerator_type, denominator_type = TEXTBOOK_RATIOS[metric]
        operations.append({
            "operation_id": "metric." + metric,
            "formula_id": ratio_formulas[metric]["formula_id"],
            "operand_type": "RATIONAL",
            "metric": metric,
            "numerator": operation_id_of(numerator_type),
            "denominator": operation_id_of(denominator_type),
        })
    return {
        "schema": SPEC_SCHEMA,
        "contract": CONTRACT,
        "registry_digest": digest_of(registry),
        "specification_id": source["specification_id"],
        "source": {"source_id": source["source_id"], "record_digest": digest_of(source)},
        "inputs": inputs,
        "operations": operations,
        "requested_metrics": requested,
        "decimal_policy": source["decimal_policy"],
    }


def assess_decimal(text: object, places: object, rounding: object, unit: object, numerator: int, denominator: int, registry: dict) -> object:
    if type(text) is not str or type(places) is not int or not 0 <= places <= registry["limits"]["max_decimal_places"]:
        return None
    if type(rounding) is not str or rounding not in registry["rounding_policies"]:
        return None
    if type(unit) is not str or unit not in registry["units"]:
        return None
    pattern = r"[0-9]+" if places == 0 else r"[0-9]+\.[0-9]{%d}" % places
    if re.fullmatch(pattern, text) is None:
        return None
    claimed = int(text.replace(".", ""))
    grid = numerator * registry["units"][unit] * 10 ** places
    difference = grid - claimed * denominator
    if rounding == "TRUNCATE":
        valid = 0 <= difference < denominator
    elif rounding == "HALF_UP":
        valid = 2 * abs(difference) < denominator or 2 * difference == -denominator
    else:
        valid = 2 * abs(difference) < denominator or (2 * abs(difference) == denominator and claimed % 2 == 0)
    if not valid:
        return None
    return VERIFIED_EXACT if difference == 0 else VERIFIED_APPROXIMATION


def specification_failure(spec: object, expected: dict) -> object:
    if type(spec) is not dict or frozenset(spec) != SPEC_MEMBERS:
        return ("SPEC_MISMATCH", "member set")
    for key in ("schema", "contract", "registry_digest", "specification_id", "requested_metrics", "decimal_policy"):
        if spec[key] != expected[key]:
            return ("SPEC_MISMATCH", key)
    if spec["source"] != expected["source"]:
        return ("SOURCE_RECORD_MISMATCH", "source")
    if spec["inputs"] != expected["inputs"]:
        return ("OPERAND_SUBSTITUTION", "inputs")
    if type(spec["operations"]) is not list or len(spec["operations"]) != len(expected["operations"]):
        return ("SPEC_MISMATCH", "operation count")
    for observed, wanted in zip(spec["operations"], expected["operations"]):
        if observed == wanted:
            continue
        if type(observed) is not dict:
            return ("SPEC_MISMATCH", "operation entry")
        if observed.get("formula_id") != wanted["formula_id"]:
            return ("FORMULA_MISMATCH", wanted["operation_id"])
        if observed.get("numerator") != wanted.get("numerator"):
            return ("NUMERATOR_SUBSTITUTION", wanted["operation_id"])
        if observed.get("denominator") != wanted.get("denominator"):
            return ("DENOMINATOR_SUBSTITUTION", wanted["operation_id"])
        if observed.get("arguments") != wanted.get("arguments"):
            return ("OPERAND_SUBSTITUTION", wanted["operation_id"])
        return ("SPEC_MISMATCH", wanted["operation_id"])
    return None


def check_coverage(observed: list, expected: list) -> None:
    if len(set(observed)) != len(observed):
        raise Rejection("DUPLICATE_RESULT", "operation identifiers repeat")
    missing = sorted(set(expected) - set(observed))
    if missing:
        raise Rejection("MISSING_RESULT", missing[0])
    extra = sorted(set(observed) - set(expected))
    if extra:
        raise Rejection("UNEXPECTED_RESULT", extra[0])


def check_report_shape(report: object, spec: dict, expected: dict) -> None:
    require_members(report, REPORT_MEMBERS, "MALFORMED_REPORT")
    if report["schema"] != REPORT_SCHEMA or report["contract"] != CONTRACT:
        raise Rejection("MALFORMED_REPORT", "schema or contract")
    if report["registry_digest"] != expected["registry_digest"]:
        raise Rejection("REGISTRY_MISMATCH", "report registry digest")
    if report["spec_digest"] != digest_of(spec):
        raise Rejection("SPEC_DIGEST_MISMATCH", "report spec digest")
    if report["specification_id"] != spec["specification_id"]:
        raise Rejection("MALFORMED_REPORT", "specification identifier")
    require_members(report["executor"], frozenset({"name", "version"}), "MALFORMED_REPORT")
    limits = report["limits_observed"]
    if type(limits) is not dict or frozenset(limits) != frozenset({"operation_count", "max_intermediate_bits"}):
        raise Rejection("MALFORMED_REPORT", "limits_observed")
    if any(type(limits[key]) is not int for key in limits):
        raise Rejection("MALFORMED_REPORT", "limits_observed types")
    if type(report["values"]) is not list or type(report["results"]) is not list:
        raise Rejection("MALFORMED_REPORT", "values and results must be lists")
    for entry in report["values"]:
        require_members(entry, VALUE_MEMBERS, "MALFORMED_REPORT")
        if type(entry["operation_id"]) is not str or type(entry["operand_type"]) is not str or type(entry["value"]) is not int:
            raise Rejection("MALFORMED_REPORT", "value entry types")
    for entry in report["results"]:
        require_members(entry, RESULT_MEMBERS, "MALFORMED_REPORT")
        require_members(entry["operands"], OPERAND_MEMBERS, "MALFORMED_REPORT")
        if entry["status"] not in ("EXACT", "UNDEFINED") or type(entry["rendering"]) is not str:
            raise Rejection("MALFORMED_REPORT", "result status or rendering")
        if entry["value"] is not None:
            require_members(entry["value"], OPERAND_MEMBERS, "MALFORMED_REPORT")
            if any(type(entry["value"][key]) is not int for key in OPERAND_MEMBERS):
                raise Rejection("MALFORMED_REPORT", "rational value types")
        if entry["decimal"] is not None:
            require_members(entry["decimal"], DECIMAL_MEMBERS, "MALFORMED_REPORT")
    value_ids = [entry["operation_id"] for entry in report["values"]]
    check_coverage(value_ids, [op["operation_id"] for op in expected["inputs"] + expected["operations"] if op["operand_type"] != "RATIONAL"])
    result_ids = [entry["operation_id"] for entry in report["results"]]
    check_coverage(result_ids, [op["operation_id"] for op in expected["operations"] if op["operand_type"] == "RATIONAL"])


def judge_value(op: dict, entry: dict, cells: dict, states: dict) -> dict:
    expected = expected_operand(op["operand_type"], cells)
    if entry["operand_type"] != op["operand_type"] or type(entry["value"]) is not int or entry["value"] != expected:
        return {"state": FAILED, "code": "VALUE_MISMATCH", "detail": f"{op['operation_id']}: reported {entry['value']}, independent {expected}"}
    if any(states[reference] != VERIFIED_EXACT for reference in op.get("arguments", [])):
        return {"state": BLOCKED_UPSTREAM, "code": "UPSTREAM_FAILURE", "detail": op["operation_id"]}
    return {"state": VERIFIED_EXACT, "code": None, "detail": None}


def ratio_failure_code(entry: dict, reference: object, decimal_ok: object) -> str:
    if (reference is None) != (entry["status"] == "UNDEFINED"):
        return "UNDEFINED_REPRESENTATION"
    value = entry["value"]
    if reference is not None and type(value) is dict and value != {"numerator": reference[0], "denominator": reference[1]}:
        if value["numerator"] * reference[1] == reference[0] * value["denominator"]:
            return "NON_CANONICAL_RATIONAL"
    if decimal_ok is False:
        return "DECIMAL_MISMATCH"
    return "VALUE_MISMATCH"


def judge_ratio(op: dict, entry: dict, cells: dict, policy: object, states: dict, renderings: dict, registry: dict) -> dict:
    numerator_type, denominator_type = TEXTBOOK_RATIOS[op["metric"]]
    reference = expected_ratio(op["metric"], cells)
    identity_ok = (
        entry["metric"] == op["metric"]
        and entry["formula_id"] == op["formula_id"]
        and entry["operands"] == {"numerator": op["numerator"], "denominator": op["denominator"]}
        and entry["rendering"] == renderings[op["formula_id"]]
    )
    decimal_ok = None
    if reference is None:
        value_ok = (
            entry["status"] == "UNDEFINED"
            and entry["value"] is None
            and entry["undefined_reason"] == "ZERO_DENOMINATOR"
            and entry["undefined_operand"] == op["denominator"]
            and entry["decimal"] is None
        )
        passing = VERIFIED_UNDEFINED
    else:
        value_ok = (
            entry["status"] == "EXACT"
            and entry["value"] == {"numerator": reference[0], "denominator": reference[1]}
            and entry["undefined_reason"] is None
            and entry["undefined_operand"] is None
        )
        passing = VERIFIED_EXACT
        if value_ok and policy is None:
            value_ok = entry["decimal"] is None
        elif value_ok:
            decimal = entry["decimal"]
            if type(decimal) is not dict or frozenset(decimal) != DECIMAL_MEMBERS or decimal["places"] != policy["places"] or decimal["rounding"] != policy["rounding"] or decimal["unit"] != policy["unit"]:
                decimal_ok = False
            else:
                decimal_state = assess_decimal(decimal["text"], decimal["places"], decimal["rounding"], decimal["unit"], reference[0], reference[1], registry)
                decimal_ok = decimal_state is not None
            value_ok = decimal_ok is True
    if not (identity_ok and value_ok):
        code = "IDENTITY_MISMATCH" if not identity_ok else ratio_failure_code(entry, reference, decimal_ok)
        return {"state": FAILED, "decimal_state": None, "code": code, "detail": op["operation_id"]}
    if not all(states[reference_id] == VERIFIED_EXACT for reference_id in (op["numerator"], op["denominator"])):
        return {"state": BLOCKED_UPSTREAM, "decimal_state": None, "code": "UPSTREAM_FAILURE", "detail": op["operation_id"]}
    return {"state": passing, "decimal_state": decimal_state if reference is not None and policy is not None else None, "code": None, "detail": None}


def collapse_failure(outputs: list, expected_outputs: list) -> object:
    if len(outputs) >= 3 and len(set(outputs)) == 1 and len(set(expected_outputs)) > 1:
        return {"code": "CONSTANT_OUTPUT_COLLAPSE", "operation_id": None, "detail": "identical outputs across requested metrics"}
    return None


def blocked_record(source: object, spec: object, report: object, rejection: Rejection) -> dict:
    identifier = spec.get("specification_id") if type(spec) is dict else None
    return {
        "schema": RECORD_SCHEMA,
        "contract": CONTRACT,
        "verifier": VERIFIER,
        "specification_id": identifier if type(identifier) is str else None,
        "source_record_digest": digest_or_none(source),
        "spec_digest": digest_or_none(spec),
        "report_digest": digest_or_none(report),
        "operation_states": [],
        "result_states": [],
        "failures": [{"code": rejection.code, "operation_id": None, "detail": rejection.detail}],
        "release": {"decision": "BLOCKED", "blocking_operation_ids": []},
    }


def _verify_report(source: object, spec: object, report: object, registry: dict) -> dict:
    try:
        check_registry(registry)
        cells, requested, policy = validate_source(source, registry)
        source_digest = digest_of(source)
        expected = expected_specification(source, registry)
        mismatch = specification_failure(spec, expected)
        if mismatch is not None:
            raise Rejection(mismatch[0], mismatch[1])
        check_report_shape(report, spec, expected)
    except Rejection as rejection:
        return blocked_record(source, spec, report, rejection)
    renderings = {formula["formula_id"]: formula["rendering"] for formula in registry["formulas"] if formula["kind"] == "RATIO"}
    values_by_id = {entry["operation_id"]: entry for entry in report["values"]}
    results_by_id = {entry["operation_id"]: entry for entry in report["results"]}
    states: dict = {}
    failures = []
    node_records = []
    for op in expected["inputs"] + expected["operations"]:
        identifier = op["operation_id"]
        is_ratio = op["operand_type"] == "RATIONAL"
        if is_ratio:
            judged = judge_ratio(op, results_by_id[identifier], cells, policy, states, renderings, registry)
            reported = results_by_id[identifier]
        else:
            judged = judge_value(op, values_by_id[identifier], cells, states)
            reported = values_by_id[identifier]
        states[identifier] = judged["state"]
        if judged["code"] is not None:
            failures.append({"code": judged["code"], "operation_id": identifier, "detail": str(judged["detail"])})
        node_records.append({
            "operation_id": identifier,
            "operand_type": op["operand_type"],
            "metric": op.get("metric"),
            "state": judged["state"],
            "decimal_state": judged.get("decimal_state"),
            "binding_digest": digest_of({"contract": CONTRACT, "source": source_digest, "operation": op, "reported": reported}),
        })
    ratio_nodes = [node for node in node_records if node["operand_type"] == "RATIONAL"]
    if len(ratio_nodes) >= 3:
        outputs = [canonical_text([results_by_id[node["operation_id"]]["status"], results_by_id[node["operation_id"]]["value"], results_by_id[node["operation_id"]]["decimal"]]) for node in ratio_nodes]
        expected_outputs = [canonical_text(list(expected_ratio(node["metric"], cells)) if expected_ratio(node["metric"], cells) else "UNDEFINED") for node in ratio_nodes]
        collapse = collapse_failure(outputs, expected_outputs)
        if collapse is not None:
            failures.append(collapse)
    blocking = [node["operation_id"] for node in node_records if node["state"] not in PASSING]
    decision = "AUTHORIZED" if not blocking and not failures else "BLOCKED"
    return {
        "schema": RECORD_SCHEMA,
        "contract": CONTRACT,
        "verifier": VERIFIER,
        "specification_id": spec["specification_id"],
        "source_record_digest": source_digest,
        "spec_digest": digest_of(spec),
        "report_digest": digest_of(report),
        "operation_states": [{k: node[k] for k in ("operation_id", "operand_type", "state", "binding_digest")} for node in node_records],
        "result_states": [{k: node[k] for k in ("metric", "operation_id", "state", "decimal_state", "binding_digest")} for node in ratio_nodes],
        "failures": failures,
        "release": {"decision": decision, "blocking_operation_ids": blocking},
    }


def verify_report(source: object, spec: object, report: object, registry: dict) -> dict:
    try:
        return _verify_report(source, spec, report, registry)
    except Rejection as rejection:
        return blocked_record(source, spec, report, rejection)


def record_is_current(record: dict, source: object, spec: object, report: object, registry: dict) -> bool:
    fresh = verify_report(source, spec, report, registry)
    return fresh["operation_states"] == record["operation_states"] and fresh["result_states"] == record["result_states"]


def judge_claim(claim: dict, cells: dict, registry: dict) -> tuple:
    reference = expected_ratio(claim["metric"], cells)
    keys = frozenset(claim)
    if keys == UNDEFINED_CLAIM_MEMBERS:
        if claim["undefined"] is True and reference is None:
            return VERIFIED_UNDEFINED, None
        return FAILED, "CLAIM_MISMATCH"
    if reference is None:
        return FAILED, "CLAIM_MISMATCH"
    if keys == EXACT_CLAIM_MEMBERS:
        numerator, denominator = claim["numerator"], claim["denominator"]
        if type(numerator) is int and type(denominator) is int and denominator > 0 and (numerator, denominator) == reference:
            return VERIFIED_EXACT, None
        if type(numerator) is int and type(denominator) is int and denominator > 0 and numerator * reference[1] == reference[0] * denominator:
            return FAILED, "NON_CANONICAL_RATIONAL"
        return FAILED, "CLAIM_MISMATCH"
    if keys == DECIMAL_CLAIM_MEMBERS:
        state = assess_decimal(claim["decimal"], claim["places"], claim["rounding"], claim["unit"], reference[0], reference[1], registry)
        return (state, None) if state is not None else (FAILED, "CLAIM_MISMATCH")
    raise Rejection("MALFORMED_CLAIMS", "claim members")


def blocked_claim_record(source: object, claims: object, rejection: Rejection) -> dict:
    return {
        "schema": CLAIM_RECORD_SCHEMA,
        "contract": CONTRACT,
        "verifier": VERIFIER,
        "specification_id": None,
        "source_record_digest": digest_or_none(source),
        "claims_digest": digest_or_none(claims),
        "claim_states": [],
        "summary": {"verified": 0, "total": 0},
        "failures": [{"code": rejection.code, "operation_id": None, "detail": rejection.detail}],
        "release": {"decision": "BLOCKED", "blocking_metrics": []},
    }


def _verify_claims(source: object, claims: object, registry: dict) -> dict:
    try:
        check_registry(registry)
        cells, requested, _ = validate_source(source, registry)
        source_digest = digest_of(source)
        require_members(claims, CLAIMS_MEMBERS, "MALFORMED_CLAIMS")
        if claims["schema"] != CLAIMS_SCHEMA or type(claims["claims"]) is not list:
            raise Rejection("MALFORMED_CLAIMS", "schema or claims list")
    except Rejection as rejection:
        return blocked_claim_record(source, claims, rejection)
    failures = []
    states: dict = {}
    representations: dict = {}
    for claim in claims["claims"]:
        if type(claim) is not dict or type(claim.get("metric")) is not str:
            return blocked_claim_record(source, claims, Rejection("MALFORMED_CLAIMS", "claim entry"))
        metric = claim["metric"]
        if metric not in requested:
            failures.append({"code": "UNEXPECTED_CLAIM", "operation_id": metric, "detail": metric})
            continue
        if metric in states:
            failures.append({"code": "DUPLICATE_CLAIM", "operation_id": metric, "detail": metric})
            continue
        try:
            state, code = judge_claim(claim, cells, registry)
            representations[metric] = canonical_text([claim.get("decimal"), claim.get("unit"), claim.get("numerator"), claim.get("denominator"), claim.get("undefined")])
        except Rejection as rejection:
            return blocked_claim_record(source, claims, rejection)
        states[metric] = (state, digest_of({"contract": CONTRACT, "source": source_digest, "claim": claim}))
        if code is not None:
            failures.append({"code": code, "operation_id": metric, "detail": metric})
    for metric in requested:
        if metric not in states:
            failures.append({"code": "MISSING_CLAIM", "operation_id": metric, "detail": metric})
            states[metric] = (FAILED, None)
    expected_outputs = [canonical_text(list(expected_ratio(metric, cells)) if expected_ratio(metric, cells) else "UNDEFINED") for metric in requested]
    collapse = collapse_failure([representations[metric] for metric in requested if metric in representations], expected_outputs)
    if collapse is not None and len(representations) == len(requested):
        failures.append(collapse)
    blocking = [metric for metric in requested if states[metric][0] not in PASSING]
    verified = len(requested) - len(blocking)
    decision = "AUTHORIZED" if not blocking and not failures else "BLOCKED"
    return {
        "schema": CLAIM_RECORD_SCHEMA,
        "contract": CONTRACT,
        "verifier": VERIFIER,
        "specification_id": source["specification_id"],
        "source_record_digest": source_digest,
        "claims_digest": digest_of(claims),
        "claim_states": [{"metric": metric, "state": states[metric][0], "binding_digest": states[metric][1]} for metric in sorted(states)],
        "summary": {"verified": verified, "total": len(requested)},
        "failures": failures,
        "release": {"decision": decision, "blocking_metrics": blocking},
    }


def verify_claims(source: object, claims: object, registry: dict) -> dict:
    try:
        return _verify_claims(source, claims, registry)
    except Rejection as rejection:
        return blocked_claim_record(source, claims, rejection)
