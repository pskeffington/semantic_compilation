import os
from fractions import Fraction

from exact_math_execution.codec import Rejection, digest_of, parse_document

SPEC_SCHEMA = "semantic-compilation.math-spec/1"
REPORT_SCHEMA = "semantic-compilation.math-report/1"
REGISTRY_SCHEMA = "semantic-compilation.math-registry/1"
REGISTRY_PATH = os.path.normpath(
    os.path.join(os.path.dirname(os.path.abspath(__file__)), os.pardir, os.pardir, "contracts", "confusion-registry.v1.json")
)
EXECUTOR = {"name": "exact-math-execution", "version": "0.1.0"}
SPEC_MEMBERS = frozenset({"schema", "contract", "registry_digest", "specification_id", "source", "inputs", "operations", "requested_metrics", "decimal_policy"})
SOURCE_MEMBERS = frozenset({"source_id", "record_digest"})
INPUT_MEMBERS = frozenset({"operation_id", "operand_type", "value"})
SUM_MEMBERS = frozenset({"operation_id", "formula_id", "operand_type", "arguments"})
RATIO_MEMBERS = frozenset({"operation_id", "formula_id", "operand_type", "metric", "numerator", "denominator"})
POLICY_MEMBERS = frozenset({"rounding", "places", "unit"})


def load_registry(path: str = REGISTRY_PATH) -> dict:
    with open(path, "rb") as handle:
        registry = parse_document(handle.read())
    if type(registry) is not dict or registry.get("schema") != REGISTRY_SCHEMA:
        raise Rejection("INVALID_REGISTRY", "schema")
    return registry


def require_members(entry: object, expected: frozenset, label: str) -> None:
    if type(entry) is not dict or frozenset(entry) != expected:
        raise Rejection("INVALID_SPEC", label)


def require_text(value: object, label: str) -> str:
    if type(value) is not str:
        raise Rejection("INVALID_SPEC", label)
    return value


class Tracker:
    def __init__(self, limit: int) -> None:
        self.limit = limit
        self.peak = 0

    def admit(self, value: int) -> int:
        width = abs(value).bit_length()
        self.peak = max(self.peak, width)
        if width > self.limit:
            raise Rejection("LIMIT_EXCEEDED", "intermediate bit length")
        return value


def validate_header(spec: object, registry: dict) -> None:
    require_members(spec, SPEC_MEMBERS, "specification members")
    if spec["schema"] != SPEC_SCHEMA:
        raise Rejection("INVALID_SPEC", "schema")
    if spec["contract"] != registry["contract"]:
        raise Rejection("CONTRACT_MISMATCH", str(spec["contract"]))
    if spec["registry_digest"] != digest_of(registry):
        raise Rejection("REGISTRY_MISMATCH", "registry digest")
    require_text(spec["specification_id"], "specification_id")
    require_members(spec["source"], SOURCE_MEMBERS, "source members")


def validate_policy(raw: object, registry: dict) -> object:
    if raw is None:
        return None
    require_members(raw, POLICY_MEMBERS, "decimal_policy members")
    places = raw["places"]
    if type(places) is not int or not 0 <= places <= registry["limits"]["max_decimal_places"]:
        raise Rejection("INVALID_POLICY", "places")
    if type(raw["rounding"]) is not str or raw["rounding"] not in registry["rounding_policies"]:
        raise Rejection("INVALID_POLICY", "rounding")
    if type(raw["unit"]) is not str or raw["unit"] not in registry["units"]:
        raise Rejection("INVALID_POLICY", "unit")
    return {"rounding": raw["rounding"], "places": places, "unit": raw["unit"]}


def collect_nodes(spec: dict, registry: dict, formulas: dict) -> dict:
    cell_types = {cell["operand_type"] for cell in registry["cells"]}
    limit = registry["limits"]["max_input_value"]
    raw_inputs = spec["inputs"]
    raw_operations = spec["operations"]
    if type(raw_inputs) is not list or type(raw_operations) is not list:
        raise Rejection("INVALID_SPEC", "inputs and operations must be lists")
    if len(raw_inputs) + len(raw_operations) > registry["limits"]["max_operations"]:
        raise Rejection("LIMIT_EXCEEDED", "operation count")
    nodes: dict = {}
    declared_types = []
    for entry in raw_inputs:
        require_members(entry, INPUT_MEMBERS, "input members")
        identifier = require_text(entry["operation_id"], "operation_id")
        if identifier in nodes:
            raise Rejection("DUPLICATE_ID", identifier)
        if type(entry["operand_type"]) is not str or entry["operand_type"] not in cell_types:
            raise Rejection("UNKNOWN_OPERAND_TYPE", str(entry["operand_type"]))
        value = entry["value"]
        if type(value) is not int:
            raise Rejection("TYPE_ERROR", identifier)
        if value < 0:
            raise Rejection("DOMAIN_ERROR", identifier)
        if value > limit:
            raise Rejection("LIMIT_EXCEEDED", identifier)
        nodes[identifier] = {"kind": "input", "operand_type": entry["operand_type"], "value": value}
        declared_types.append(entry["operand_type"])
    if sorted(declared_types) != sorted(cell_types):
        raise Rejection("INCOMPLETE_BINDING", "each cell exactly once")
    for entry in raw_operations:
        if type(entry) is not dict or "formula_id" not in entry or "operation_id" not in entry:
            raise Rejection("INVALID_SPEC", "operation members")
        identifier = require_text(entry["operation_id"], "operation_id")
        if identifier in nodes:
            raise Rejection("DUPLICATE_ID", identifier)
        formula_id = require_text(entry["formula_id"], "formula_id")
        if formula_id not in formulas:
            raise Rejection("UNKNOWN_FORMULA", formula_id)
        formula = formulas[formula_id]
        if formula["kind"] == "SUM":
            require_members(entry, SUM_MEMBERS, "sum members")
            if entry["operand_type"] != formula["output_type"] or type(entry["arguments"]) is not list:
                raise Rejection("OPERAND_TYPE_MISMATCH", identifier)
            arguments = [require_text(argument, "argument") for argument in entry["arguments"]]
            nodes[identifier] = {"kind": "sum", "operand_type": formula["output_type"], "formula_id": formula_id, "arguments": arguments}
        elif formula["kind"] == "RATIO":
            require_members(entry, RATIO_MEMBERS, "ratio members")
            if entry["operand_type"] != "RATIONAL" or entry["metric"] != formula["metric"]:
                raise Rejection("OPERAND_TYPE_MISMATCH", identifier)
            nodes[identifier] = {
                "kind": "ratio",
                "operand_type": "RATIONAL",
                "formula_id": formula_id,
                "metric": formula["metric"],
                "numerator": require_text(entry["numerator"], "numerator"),
                "denominator": require_text(entry["denominator"], "denominator"),
            }
        else:
            raise Rejection("INVALID_SPEC", "formula kind")
    for identifier, node in nodes.items():
        if node["kind"] == "sum":
            formula = formulas[node["formula_id"]]
            for argument in node["arguments"]:
                if argument not in nodes:
                    raise Rejection("DANGLING_REFERENCE", argument)
            observed = sorted(nodes[argument]["operand_type"] for argument in node["arguments"])
            if observed != sorted(formula["arguments"]):
                raise Rejection("OPERAND_TYPE_MISMATCH", identifier)
        elif node["kind"] == "ratio":
            formula = formulas[node["formula_id"]]
            for role, expected_type in (("numerator", formula["numerator_type"]), ("denominator", formula["denominator_type"])):
                reference = node[role]
                if reference not in nodes:
                    raise Rejection("DANGLING_REFERENCE", reference)
                if nodes[reference]["operand_type"] != expected_type:
                    raise Rejection("DENOMINATOR_SUBSTITUTION" if role == "denominator" else "NUMERATOR_SUBSTITUTION", identifier)
    return nodes


def topological_order(nodes: dict) -> list:
    dependencies = {}
    for identifier, node in nodes.items():
        if node["kind"] == "input":
            dependencies[identifier] = []
        elif node["kind"] == "sum":
            dependencies[identifier] = list(node["arguments"])
        else:
            dependencies[identifier] = [node["numerator"], node["denominator"]]
    dependents = {identifier: [] for identifier in nodes}
    waiting = {}
    for identifier, required in dependencies.items():
        waiting[identifier] = len(required)
        for requirement in required:
            dependents[requirement].append(identifier)
    ready = sorted(identifier for identifier in nodes if waiting[identifier] == 0)
    order = []
    while ready:
        identifier = ready.pop(0)
        order.append(identifier)
        for dependent in dependents[identifier]:
            waiting[dependent] -= 1
            if waiting[dependent] == 0:
                ready.append(dependent)
        ready.sort()
    if len(order) != len(nodes):
        raise Rejection("CYCLE", ",".join(sorted(set(nodes) - set(order))))
    return order


def render_decimal(fraction: Fraction, policy: dict, units: dict, tracker: Tracker) -> dict:
    places = policy["places"]
    scaled = tracker.admit(fraction.numerator * units[policy["unit"]] * 10 ** places)
    quotient, remainder = divmod(scaled, fraction.denominator)
    doubled = 2 * remainder
    if policy["rounding"] == "HALF_EVEN":
        if doubled > fraction.denominator or (doubled == fraction.denominator and quotient % 2 == 1):
            quotient += 1
    elif policy["rounding"] == "HALF_UP":
        if doubled >= fraction.denominator:
            quotient += 1
    tracker.admit(quotient)
    integer_part, fractional_part = divmod(quotient, 10 ** places)
    text = str(integer_part) if places == 0 else str(integer_part) + "." + str(fractional_part).zfill(places)
    return {"text": text, "places": places, "rounding": policy["rounding"], "unit": policy["unit"]}


def evaluate_ratio(identifier: str, node: dict, values: dict, registry: dict, policy: object, tracker: Tracker) -> dict:
    numerator = values[node["numerator"]]
    denominator = values[node["denominator"]]
    if denominator == 0:
        return {
            "status": "UNDEFINED",
            "value": None,
            "undefined_reason": "ZERO_DENOMINATOR",
            "undefined_operand": node["denominator"],
            "decimal": None,
        }
    fraction = Fraction(numerator, denominator)
    if fraction > 1:
        raise Rejection("DOMAIN_ERROR", identifier)
    tracker.admit(fraction.numerator)
    tracker.admit(fraction.denominator)
    decimal = None if policy is None else render_decimal(fraction, policy, registry["units"], tracker)
    return {
        "status": "EXACT",
        "value": {"numerator": fraction.numerator, "denominator": fraction.denominator},
        "undefined_reason": None,
        "undefined_operand": None,
        "decimal": decimal,
    }


def evaluate(nodes: dict, order: list, registry: dict, policy: object, tracker: Tracker) -> tuple:
    values: dict = {}
    results: dict = {}
    for identifier in order:
        node = nodes[identifier]
        if node["kind"] == "input":
            values[identifier] = tracker.admit(node["value"])
        elif node["kind"] == "sum":
            values[identifier] = tracker.admit(sum(values[argument] for argument in node["arguments"]))
        else:
            results[identifier] = evaluate_ratio(identifier, node, values, registry, policy, tracker)
    return values, results


def execute_specification(spec: object, registry: dict) -> dict:
    validate_header(spec, registry)
    formulas = {formula["formula_id"]: formula for formula in registry["formulas"]}
    policy = validate_policy(spec["decimal_policy"], registry)
    nodes = collect_nodes(spec, registry, formulas)
    expected_metrics = sorted(node["metric"] for node in nodes.values() if node["kind"] == "ratio")
    if spec["requested_metrics"] != expected_metrics:
        raise Rejection("REQUESTED_MISMATCH", "requested_metrics does not match metric operations")
    order = topological_order(nodes)
    tracker = Tracker(registry["limits"]["max_intermediate_bits"])
    values, results = evaluate(nodes, order, registry, policy, tracker)
    spec_order = [entry["operation_id"] for entry in spec["inputs"]] + [entry["operation_id"] for entry in spec["operations"]]
    value_entries = []
    result_entries = []
    for identifier in spec_order:
        node = nodes[identifier]
        if node["kind"] == "ratio":
            result_entries.append({
                "operation_id": identifier,
                "metric": node["metric"],
                "formula_id": node["formula_id"],
                "rendering": formulas[node["formula_id"]]["rendering"],
                "operands": {"numerator": node["numerator"], "denominator": node["denominator"]},
                **results[identifier],
            })
        else:
            value_entries.append({"operation_id": identifier, "operand_type": node["operand_type"], "value": values[identifier]})
    return {
        "schema": REPORT_SCHEMA,
        "contract": registry["contract"],
        "registry_digest": spec["registry_digest"],
        "spec_digest": digest_of(spec),
        "specification_id": spec["specification_id"],
        "executor": dict(EXECUTOR),
        "values": value_entries,
        "results": result_entries,
        "limits_observed": {"operation_count": len(nodes), "max_intermediate_bits": tracker.peak},
    }
