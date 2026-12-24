import os
import re

from semantic_math_compile.codec import Rejection, digest_of, parse_document

REQUEST_SCHEMA = "semantic-compilation.math-request/1"
SOURCE_SCHEMA = "semantic-compilation.math-source-record/1"
SPEC_SCHEMA = "semantic-compilation.math-spec/1"
REGISTRY_SCHEMA = "semantic-compilation.math-registry/1"
REGISTRY_PATH = os.path.normpath(
    os.path.join(os.path.dirname(os.path.abspath(__file__)), os.pardir, os.pardir, "contracts", "confusion-registry.v1.json")
)
IDENTIFIER_PATTERN = re.compile(r"[a-z][a-z0-9_.-]{0,63}")
REQUIRED_MEMBERS = frozenset({"schema", "specification_id", "source_id", "cells", "metrics"})
OPTIONAL_MEMBERS = frozenset({"declared_marginals", "operand_declarations", "decimal_policy"})
POLICY_MEMBERS = frozenset({"rounding", "places", "unit"})
DECLARATION_MEMBERS = frozenset({"metric", "numerator", "denominator"})


def load_registry(path: str = REGISTRY_PATH) -> dict:
    with open(path, "rb") as handle:
        registry = parse_document(handle.read())
    if type(registry) is not dict or registry.get("schema") != REGISTRY_SCHEMA:
        raise Rejection("INVALID_REGISTRY", "schema")
    return registry


def check_identifier(value: object) -> str:
    if type(value) is not str or IDENTIFIER_PATTERN.fullmatch(value) is None:
        raise Rejection("INVALID_IDENTIFIER", repr(value))
    return value


def check_count(value: object, name: str, limit: int) -> int:
    if type(value) is list:
        raise Rejection("AMBIGUOUS_BINDING", name)
    if type(value) is not int:
        raise Rejection("TYPE_ERROR", name)
    if value < 0:
        raise Rejection("DOMAIN_ERROR", name)
    if value > limit:
        raise Rejection("LIMIT_EXCEEDED", name)
    return value


class Catalog:
    def __init__(self, registry: dict) -> None:
        self.cell_names = {cell["operand_type"]: cell["name"] for cell in registry["cells"]}
        self.sums = [formula for formula in registry["formulas"] if formula["kind"] == "SUM"]
        self.sum_by_type = {formula["output_type"]: formula for formula in self.sums}
        self.ratios = {formula["metric"]: formula for formula in registry["formulas"] if formula["kind"] == "RATIO"}
        self.known_types = set(self.cell_names) | set(self.sum_by_type)

    def operation_id(self, operand_type: str) -> str:
        if operand_type in self.cell_names:
            return "in." + self.cell_names[operand_type]
        return "sum." + operand_type

    def value(self, operand_type: str, cells: dict) -> int:
        if operand_type in self.cell_names:
            return cells[self.cell_names[operand_type]]
        formula = self.sum_by_type[operand_type]
        return sum(cells[self.cell_names[argument]] for argument in formula["arguments"])


def validate_cells(raw: object, registry: dict) -> dict:
    if type(raw) is not dict:
        raise Rejection("TYPE_ERROR", "cells must be an object")
    names = [cell["name"] for cell in registry["cells"]]
    unknown = sorted(set(raw) - set(names))
    if unknown:
        raise Rejection("UNKNOWN_CELL", unknown[0])
    missing = [name for name in names if name not in raw]
    if missing:
        raise Rejection("INCOMPLETE_BINDING", missing[0])
    limit = registry["limits"]["max_input_value"]
    return {name: check_count(raw[name], name, limit) for name in names}


def validate_metrics(raw: object, catalog: Catalog, limits: dict) -> list:
    if type(raw) is not list:
        raise Rejection("TYPE_ERROR", "metrics must be a list")
    if not raw:
        raise Rejection("EMPTY_REQUEST", "metrics")
    if len(raw) > limits["max_metrics"]:
        raise Rejection("LIMIT_EXCEEDED", "metrics")
    seen: set = set()
    for metric in raw:
        if type(metric) is not str:
            raise Rejection("TYPE_ERROR", "metric identifier")
        if metric not in catalog.ratios:
            raise Rejection("UNKNOWN_METRIC", metric)
        if metric in seen:
            raise Rejection("DUPLICATE_METRIC", metric)
        seen.add(metric)
    return sorted(seen)


def validate_declared_marginals(raw: object, catalog: Catalog, cells: dict, limit: int) -> dict:
    if type(raw) is not dict:
        raise Rejection("TYPE_ERROR", "declared_marginals must be an object")
    declared = {}
    for name in sorted(raw):
        if name not in catalog.sum_by_type:
            raise Rejection("UNKNOWN_OPERAND_TYPE", name)
        value = check_count(raw[name], name, limit)
        if value != catalog.value(name, cells):
            raise Rejection("CONTRADICTORY_BINDING", name)
        declared[name] = value
    return declared


def validate_declarations(raw: object, requested: list, catalog: Catalog) -> list:
    if type(raw) is not list:
        raise Rejection("TYPE_ERROR", "operand_declarations must be a list")
    declarations = []
    for entry in raw:
        if type(entry) is not dict or frozenset(entry) != DECLARATION_MEMBERS:
            raise Rejection("INVALID_REQUEST", "declaration members")
        metric = entry["metric"]
        if type(metric) is not str or metric not in requested:
            raise Rejection("INVALID_REQUEST", "declaration for unrequested metric")
        if any(metric == item["metric"] for item in declarations):
            raise Rejection("AMBIGUOUS_BINDING", metric)
        for role in ("numerator", "denominator"):
            if type(entry[role]) is not str or entry[role] not in catalog.known_types:
                raise Rejection("UNKNOWN_OPERAND_TYPE", str(entry[role]))
        template = catalog.ratios[metric]
        if entry["numerator"] != template["numerator_type"]:
            raise Rejection("NUMERATOR_SUBSTITUTION", metric)
        if entry["denominator"] != template["denominator_type"]:
            raise Rejection("DENOMINATOR_SUBSTITUTION", metric)
        declarations.append({"metric": metric, "numerator": entry["numerator"], "denominator": entry["denominator"]})
    return sorted(declarations, key=lambda item: item["metric"])


def validate_policy(raw: object, registry: dict) -> object:
    if raw is None:
        return None
    if type(raw) is not dict or frozenset(raw) != POLICY_MEMBERS:
        raise Rejection("INVALID_POLICY", "members")
    places = raw["places"]
    if type(places) is not int or not 0 <= places <= registry["limits"]["max_decimal_places"]:
        raise Rejection("INVALID_POLICY", "places")
    if type(raw["rounding"]) is not str or raw["rounding"] not in registry["rounding_policies"]:
        raise Rejection("INVALID_POLICY", "rounding")
    if type(raw["unit"]) is not str or raw["unit"] not in registry["units"]:
        raise Rejection("INVALID_POLICY", "unit")
    return {"rounding": raw["rounding"], "places": places, "unit": raw["unit"]}


def build_operations(requested: list, catalog: Catalog) -> list:
    needed = set()
    for metric in requested:
        template = catalog.ratios[metric]
        for operand_type in (template["numerator_type"], template["denominator_type"]):
            if operand_type in catalog.sum_by_type:
                needed.add(operand_type)
    operations = []
    for formula in catalog.sums:
        if formula["output_type"] in needed:
            operations.append({
                "operation_id": catalog.operation_id(formula["output_type"]),
                "formula_id": formula["formula_id"],
                "operand_type": formula["output_type"],
                "arguments": [catalog.operation_id(argument) for argument in formula["arguments"]],
            })
    for metric in requested:
        template = catalog.ratios[metric]
        operations.append({
            "operation_id": "metric." + metric,
            "formula_id": template["formula_id"],
            "operand_type": "RATIONAL",
            "metric": metric,
            "numerator": catalog.operation_id(template["numerator_type"]),
            "denominator": catalog.operation_id(template["denominator_type"]),
        })
    return operations


def compile_request(request: object, registry: dict) -> dict:
    limits = registry["limits"]
    if type(request) is not dict:
        raise Rejection("INVALID_REQUEST", "request must be an object")
    missing = sorted(REQUIRED_MEMBERS - set(request))
    if missing:
        raise Rejection("MISSING_MEMBER", missing[0])
    unknown = sorted(set(request) - REQUIRED_MEMBERS - OPTIONAL_MEMBERS)
    if unknown:
        raise Rejection("UNKNOWN_MEMBER", unknown[0])
    if request["schema"] != REQUEST_SCHEMA:
        raise Rejection("INVALID_REQUEST", "schema")
    specification_id = check_identifier(request["specification_id"])
    source_id = check_identifier(request["source_id"])
    catalog = Catalog(registry)
    cells = validate_cells(request["cells"], registry)
    requested = validate_metrics(request["metrics"], catalog, limits)
    declared = validate_declared_marginals(request.get("declared_marginals", {}), catalog, cells, limits["max_input_value"])
    declarations = validate_declarations(request.get("operand_declarations", []), requested, catalog)
    policy = validate_policy(request.get("decimal_policy"), registry)
    source_record = {
        "schema": SOURCE_SCHEMA,
        "specification_id": specification_id,
        "source_id": source_id,
        "cells": cells,
        "requested_metrics": requested,
        "declared_marginals": declared,
        "operand_declarations": declarations,
        "decimal_policy": policy,
    }
    inputs = [
        {"operation_id": "in." + cell["name"], "operand_type": cell["operand_type"], "value": cells[cell["name"]]}
        for cell in registry["cells"]
    ]
    spec = {
        "schema": SPEC_SCHEMA,
        "contract": registry["contract"],
        "registry_digest": digest_of(registry),
        "specification_id": specification_id,
        "source": {"source_id": source_id, "record_digest": digest_of(source_record)},
        "inputs": inputs,
        "operations": build_operations(requested, catalog),
        "requested_metrics": requested,
        "decimal_policy": policy,
    }
    return {"source_record": source_record, "spec": spec, "spec_digest": digest_of(spec)}
