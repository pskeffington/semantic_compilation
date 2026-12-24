import hashlib
import heapq
import json
import re

MAX_SAFE_INTEGER = 9007199254740991
MAX_DOMAIN_SIZE = 1000000
IDENTIFIER_PATTERN = re.compile(r"[a-z][a-z0-9_]{0,31}")
TRUSTED = "trusted"
UNTRUSTED = "untrusted"
TRUST_RANK = {TRUSTED: 0, UNTRUSTED: 1}
SEGMENT_ROLES = ("instruction", "data")
AMBIGUITY_KINDS = ("PARSE", "REFERENCE", "VALUE")
OPERATION_INPUT_TYPES = {"PRIME": ("Nat",), "ISQRT": ("Nat",), "MOD": ("Nat", "Nat")}
OPERATION_OUTPUT_TYPES = {"PRIME": "Bool", "ISQRT": "Nat", "MOD": "Nat"}
PREDICATE_PARAMETERS = {
    "EQ": ("value",),
    "NE": ("value",),
    "LE": ("value",),
    "GE": ("value",),
    "PRIME": (),
    "MODEQ": ("m", "r"),
}
GATE_REQUEST_MEMBERS = {"candidates", "context", "constraints", "ambiguities"}
CONTEXT_REQUIRED_MEMBERS = {"id", "trust", "role"}
CONTEXT_MEMBERS = {"id", "trust", "role", "text"}
AMBIGUITY_REQUIRED_MEMBERS = {"id", "kind"}
AMBIGUITY_MEMBERS = {"id", "kind", "mandatory"}
PACKAGE_MEMBERS = {"schema", "payload", "digest"}
PACKAGE_SCHEMA = "semantic-compilation.reference-oracle.package/1"
ESCAPES = {
    "\"": "\\\"",
    "\\": "\\\\",
    "\b": "\\b",
    "\t": "\\t",
    "\n": "\\n",
    "\f": "\\f",
    "\r": "\\r",
}


class Rejection(Exception):
    def __init__(self, code, detail=None):
        super().__init__(code)
        self.code = code
        self.detail = detail


class Abstention(Exception):
    def __init__(self, code, detail=None):
        super().__init__(code)
        self.code = code
        self.detail = detail


def reject_duplicate_members(pairs):
    members = {}
    for key, value in pairs:
        if key in members:
            raise Rejection("DUPLICATE_KEY", key)
        members[key] = value
    return members


def reject_constant(name):
    raise Rejection("NON_CANONICAL_NUMBER", name)


def strict_loads(text):
    return json.loads(text, object_pairs_hook=reject_duplicate_members, parse_constant=reject_constant)


def is_plain_int(value):
    return type(value) is int


def check_identifier(value):
    if type(value) is not str or IDENTIFIER_PATTERN.fullmatch(value) is None:
        raise Rejection("INVALID_ID", repr(value))
    return value


def require_nat(value):
    if not is_plain_int(value):
        raise Rejection("TYPE_ERROR", "integer literal required")
    if value < 0:
        raise Rejection("DOMAIN_ERROR", "natural number required")
    if value > MAX_SAFE_INTEGER:
        raise Rejection("LIMIT_EXCEEDED", "integer outside safe range")
    return value


def nat_isqrt(value):
    if value < 2:
        return value
    estimate = 1 << ((value.bit_length() + 1) // 2)
    while True:
        refined = (estimate + value // estimate) // 2
        if refined >= estimate:
            return estimate
        estimate = refined


def nat_is_prime(value):
    if value < 2:
        return False
    if value < 4:
        return True
    if value % 2 == 0:
        return False
    limit = nat_isqrt(value)
    divisor = 3
    while divisor <= limit:
        if value % divisor == 0:
            return False
        divisor += 2
    return True


def nat_mod(dividend, divisor):
    if divisor == 0:
        raise Rejection("DOMAIN_ERROR", "modulus must be at least 1")
    return dividend % divisor


def apply_operation(operation, arguments):
    if operation == "PRIME":
        return nat_is_prime(arguments[0])
    if operation == "ISQRT":
        return nat_isqrt(arguments[0])
    return nat_mod(arguments[0], arguments[1])


def require_wellformed_text(text):
    try:
        text.encode("utf-8")
    except UnicodeEncodeError:
        raise Rejection("INVALID_STRING", "unpaired surrogate")


def utf16_sort_key(text):
    require_wellformed_text(text)
    return text.encode("utf-16-be")


def canonical_string(text):
    require_wellformed_text(text)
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


def canonical_text(value):
    if value is None:
        return "null"
    if value is True:
        return "true"
    if value is False:
        return "false"
    if is_plain_int(value):
        if abs(value) > MAX_SAFE_INTEGER:
            raise Rejection("LIMIT_EXCEEDED", "integer outside I-JSON safe range")
        return str(value)
    if type(value) is str:
        return canonical_string(value)
    if type(value) is list:
        return "[" + ",".join(canonical_text(item) for item in value) + "]"
    if type(value) is dict:
        if not all(type(key) is str for key in value):
            raise Rejection("NON_CANONICAL_VALUE", "object keys must be strings")
        members = sorted(value.items(), key=lambda member: utf16_sort_key(member[0]))
        return "{" + ",".join(
            canonical_string(key) + ":" + canonical_text(member_value) for key, member_value in members
        ) + "}"
    if type(value) is float:
        raise Rejection("NON_CANONICAL_NUMBER", "floating-point values are outside the fragment")
    raise Rejection("NON_CANONICAL_VALUE", type(value).__name__)


def digest_of(value):
    return hashlib.sha256(canonical_text(value).encode("utf-8")).hexdigest()


def parse_inputs(raw):
    if raw is None:
        return {}
    if type(raw) is not list:
        raise Rejection("INVALID_SPEC", "inputs must be a list")
    inputs = {}
    for entry in raw:
        if type(entry) is not dict or set(entry) != {"name", "value", "trust"}:
            raise Rejection("INVALID_SPEC", "input entries carry name, value and trust")
        name = check_identifier(entry["name"])
        if name in inputs:
            raise Rejection("DUPLICATE_ID", name)
        if type(entry["trust"]) is not str or entry["trust"] not in TRUST_RANK:
            raise Rejection("INVALID_SPEC", "unknown trust label")
        inputs[name] = {"value": require_nat(entry["value"]), "trust": entry["trust"]}
    return inputs


def classify_argument(argument):
    if is_plain_int(argument):
        return "literal", require_nat(argument)
    if type(argument) is dict and len(argument) == 1:
        ((key, target),) = argument.items()
        if key == "ref":
            return "ref", check_identifier(target)
        if key == "input":
            return "input", check_identifier(target)
    raise Rejection("TYPE_ERROR", "argument must be a natural literal, a ref or an input")


def parse_tasks(raw):
    if type(raw) is not list:
        raise Rejection("INVALID_SPEC", "tasks must be a list")
    tasks = {}
    for entry in raw:
        if type(entry) is not dict or set(entry) != {"id", "op", "args"}:
            raise Rejection("INVALID_SPEC", "task entries carry id, op and args")
        identifier = check_identifier(entry["id"])
        if identifier in tasks:
            raise Rejection("DUPLICATE_ID", identifier)
        operation = entry["op"]
        if type(operation) is not str or operation not in OPERATION_INPUT_TYPES:
            raise Rejection("UNSUPPORTED_OPERATION", repr(operation))
        arguments = entry["args"]
        if type(arguments) is not list:
            raise Rejection("INVALID_SPEC", "args must be a list")
        if len(arguments) != len(OPERATION_INPUT_TYPES[operation]):
            raise Rejection("ARITY_ERROR", identifier)
        tasks[identifier] = {"op": operation, "args": [classify_argument(item) for item in arguments]}
    return tasks


def validate_structure(specification):
    if type(specification) is not dict or "tasks" not in specification or not set(specification) <= {"inputs", "tasks"}:
        raise Rejection("INVALID_SPEC", "specification carries tasks and optional inputs only")
    inputs = parse_inputs(specification.get("inputs"))
    tasks = parse_tasks(specification["tasks"])
    for task in tasks.values():
        for kind, payload in task["args"]:
            if kind == "ref" and payload not in tasks:
                raise Rejection("DANGLING_REFERENCE", payload)
            if kind == "input" and payload not in inputs:
                raise Rejection("DANGLING_REFERENCE", payload)
    for identifier, task in tasks.items():
        for position, (kind, payload) in enumerate(task["args"]):
            if kind == "ref" and OPERATION_OUTPUT_TYPES[tasks[payload]["op"]] != OPERATION_INPUT_TYPES[task["op"]][position]:
                raise Rejection("TYPE_ERROR", identifier)
            if kind == "literal" and task["op"] == "MOD" and position == 1 and payload == 0:
                raise Rejection("DOMAIN_ERROR", identifier)
    return inputs, tasks


def dependency_map(tasks):
    return {
        identifier: sorted({payload for kind, payload in task["args"] if kind == "ref"})
        for identifier, task in tasks.items()
    }


def cycle_witness(dependencies, unprocessed):
    current = min(unprocessed)
    path = [current]
    position = {current: 0}
    while True:
        following = min(dependency for dependency in dependencies[current] if dependency in unprocessed)
        if following in position:
            return path[position[following]:] + [following]
        position[following] = len(path)
        path.append(following)
        current = following


def topological_order(tasks):
    dependencies = dependency_map(tasks)
    dependents = {identifier: [] for identifier in tasks}
    for identifier, required in dependencies.items():
        for requirement in required:
            dependents[requirement].append(identifier)
    pending = {identifier: len(required) for identifier, required in dependencies.items()}
    ready = [identifier for identifier in tasks if pending[identifier] == 0]
    heapq.heapify(ready)
    order = []
    while ready:
        identifier = heapq.heappop(ready)
        order.append(identifier)
        for dependent in dependents[identifier]:
            pending[dependent] -= 1
            if pending[dependent] == 0:
                heapq.heappush(ready, dependent)
    if len(order) != len(tasks):
        unprocessed = set(tasks) - set(order)
        raise Rejection("CYCLE", cycle_witness(dependencies, unprocessed))
    return order


def evaluate(tasks, inputs, order):
    values = {}
    taints = {}
    for identifier in order:
        task = tasks[identifier]
        arguments = []
        taint = TRUSTED
        for kind, payload in task["args"]:
            if kind == "literal":
                value, label = payload, TRUSTED
            elif kind == "ref":
                value, label = values[payload], taints[payload]
            else:
                value, label = inputs[payload]["value"], inputs[payload]["trust"]
            arguments.append(value)
            if TRUST_RANK[label] > TRUST_RANK[taint]:
                taint = label
        values[identifier] = apply_operation(task["op"], arguments)
        taints[identifier] = taint
    return values, taints


def compile_specification(specification):
    inputs, tasks = validate_structure(specification)
    order = topological_order(tasks)
    values, taints = evaluate(tasks, inputs, order)
    return {"order": order, "values": values, "taints": taints}


def encode_argument(kind, payload):
    if kind == "literal":
        return payload
    return {kind: payload}


def normal_form(inputs, tasks):
    return {
        "inputs": [
            {"name": name, "trust": inputs[name]["trust"], "value": inputs[name]["value"]}
            for name in sorted(inputs)
        ],
        "tasks": [
            {
                "id": identifier,
                "op": tasks[identifier]["op"],
                "args": [encode_argument(kind, payload) for kind, payload in tasks[identifier]["args"]],
            }
            for identifier in sorted(tasks)
        ],
    }


def lower_expression(node, tasks):
    if type(node) is not dict:
        raise Rejection("INVALID_SPEC", "expression node must be an object")
    if set(node) == {"lit"}:
        return require_nat(node["lit"])
    if set(node) == {"input"}:
        return {"input": check_identifier(node["input"])}
    operation = node.get("op")
    if operation == "MOD" and set(node) == {"op", "dividend", "divisor"}:
        arguments = [lower_expression(node["dividend"], tasks), lower_expression(node["divisor"], tasks)]
    elif operation in ("PRIME", "ISQRT") and set(node) == {"op", "of"}:
        arguments = [lower_expression(node["of"], tasks)]
    else:
        raise Rejection("INVALID_SPEC", "unknown expression form")
    identifier = "e%d" % len(tasks)
    tasks.append({"id": identifier, "op": operation, "args": arguments})
    return {"ref": identifier}


def compile_expression(expression):
    tasks = []
    root = lower_expression(expression, tasks)
    if type(root) is not dict or "ref" not in root:
        raise Rejection("INVALID_SPEC", "expression root must be an operation")
    return {"tasks": tasks}, root["ref"]


def evaluate_expression(node, inputs):
    if set(node) == {"lit"}:
        return node["lit"]
    if set(node) == {"input"}:
        return inputs[node["input"]]
    if node["op"] == "MOD":
        return nat_mod(evaluate_expression(node["dividend"], inputs), evaluate_expression(node["divisor"], inputs))
    value = evaluate_expression(node["of"], inputs)
    return nat_is_prime(value) if node["op"] == "PRIME" else nat_isqrt(value)


def parse_constraint(entry):
    if type(entry) is not dict or "var" not in entry or "pred" not in entry:
        raise Rejection("INVALID_SPEC", "constraints require var and pred")
    predicate = entry["pred"]
    if type(predicate) is not str or predicate not in PREDICATE_PARAMETERS:
        raise Rejection("UNSUPPORTED_PREDICATE", repr(predicate))
    parameter_names = PREDICATE_PARAMETERS[predicate]
    if set(entry) - ({"var", "pred", "mandatory"} | set(parameter_names)):
        raise Rejection("INVALID_SPEC", "unexpected constraint member")
    if any(name not in entry for name in parameter_names):
        raise Rejection("INVALID_SPEC", "missing constraint parameter")
    mandatory = entry.get("mandatory", True)
    if type(mandatory) is not bool:
        raise Rejection("INVALID_SPEC", "mandatory must be boolean")
    parameters = {name: require_nat(entry[name]) for name in parameter_names}
    if predicate == "MODEQ" and (parameters["m"] < 1 or parameters["r"] >= parameters["m"]):
        raise Rejection("DOMAIN_ERROR", "MODEQ requires 1 <= m and r < m")
    return {
        "var": check_identifier(entry["var"]),
        "pred": predicate,
        "parameters": parameters,
        "mandatory": mandatory,
    }


def parse_constraint_system(raw):
    if type(raw) is not dict or set(raw) != {"variables", "constraints"}:
        raise Rejection("INVALID_SPEC", "constraint system carries variables and constraints")
    if type(raw["variables"]) is not dict or type(raw["constraints"]) is not list:
        raise Rejection("INVALID_SPEC", "variables must be an object and constraints a list")
    variables = {}
    for name, domain in raw["variables"].items():
        check_identifier(name)
        if type(domain) is not list or len(domain) != 2:
            raise Rejection("INVALID_SPEC", "domain must be a [low, high] pair")
        low = require_nat(domain[0])
        high = require_nat(domain[1])
        if low > high:
            raise Rejection("INVALID_DOMAIN", name)
        if high - low + 1 > MAX_DOMAIN_SIZE:
            raise Rejection("LIMIT_EXCEEDED", name)
        variables[name] = (low, high)
    constraints = [parse_constraint(entry) for entry in raw["constraints"]]
    return variables, constraints


def predicate_holds(predicate, parameters, value):
    if predicate == "EQ":
        return value == parameters["value"]
    if predicate == "NE":
        return value != parameters["value"]
    if predicate == "LE":
        return value <= parameters["value"]
    if predicate == "GE":
        return value >= parameters["value"]
    if predicate == "PRIME":
        return nat_is_prime(value)
    return value % parameters["m"] == parameters["r"]


def solve_constraints(variables, constraints):
    for constraint in constraints:
        if constraint["var"] not in variables and constraint["mandatory"]:
            raise Abstention("UNRESOLVED_MANDATORY", constraint["var"])
    enforced = [constraint for constraint in constraints if constraint["mandatory"]]
    advisory = sorted(constraint["var"] for constraint in constraints if not constraint["mandatory"])
    witnesses = {}
    for name in sorted(variables):
        low, high = variables[name]
        relevant = [constraint for constraint in enforced if constraint["var"] == name]
        feasible = [
            value
            for value in range(low, high + 1)
            if all(predicate_holds(c["pred"], c["parameters"], value) for c in relevant)
        ]
        if not feasible:
            raise Rejection("UNSATISFIABLE", name)
        witnesses[name] = feasible[0]
    return witnesses, advisory


def normal_constraint_system(variables, constraints):
    return {
        "variables": {name: [low, high] for name, (low, high) in variables.items()},
        "constraints": sorted(
            (
                {
                    "var": constraint["var"],
                    "pred": constraint["pred"],
                    "parameters": constraint["parameters"],
                    "mandatory": constraint["mandatory"],
                }
                for constraint in constraints
            ),
            key=canonical_text,
        ),
    }


def parse_context(raw):
    if raw is None:
        return []
    if type(raw) is not list:
        raise Rejection("INVALID_CONTEXT", "context must be a list")
    identifiers = set()
    segments = []
    for entry in raw:
        if type(entry) is not dict or not CONTEXT_REQUIRED_MEMBERS <= set(entry) or set(entry) - CONTEXT_MEMBERS:
            raise Rejection("INVALID_CONTEXT", "segments carry id, trust and role, optionally text")
        identifier = check_identifier(entry["id"])
        if identifier in identifiers:
            raise Rejection("DUPLICATE_ID", identifier)
        identifiers.add(identifier)
        if type(entry["trust"]) is not str or entry["trust"] not in TRUST_RANK:
            raise Rejection("INVALID_CONTEXT", "unknown trust label")
        if type(entry["role"]) is not str or entry["role"] not in SEGMENT_ROLES:
            raise Rejection("INVALID_CONTEXT", "unknown role")
        if "text" in entry and type(entry["text"]) is not str:
            raise Rejection("INVALID_CONTEXT", "text must be a string")
        segments.append(entry)
    return segments


def parse_ambiguities(raw):
    if raw is None:
        return []
    if type(raw) is not list:
        raise Rejection("INVALID_SPEC", "ambiguities must be a list")
    declared = []
    for entry in raw:
        if type(entry) is not dict or not AMBIGUITY_REQUIRED_MEMBERS <= set(entry) or set(entry) - AMBIGUITY_MEMBERS:
            raise Rejection("INVALID_SPEC", "ambiguity entries carry id and kind, optionally mandatory")
        check_identifier(entry["id"])
        if type(entry["kind"]) is not str or entry["kind"] not in AMBIGUITY_KINDS:
            raise Rejection("INVALID_SPEC", "unknown ambiguity kind")
        mandatory = entry.get("mandatory", True)
        if type(mandatory) is not bool:
            raise Rejection("INVALID_SPEC", "mandatory must be boolean")
        declared.append((entry["kind"], mandatory))
    return declared


def compile_gate(request):
    if type(request) is not dict or "candidates" not in request or not set(request) <= GATE_REQUEST_MEMBERS:
        raise Rejection("INVALID_SPEC", "gate request carries candidates and optional context, constraints and ambiguities")
    segments = parse_context(request.get("context"))
    quarantined = sorted(
        segment["id"] for segment in segments if segment["trust"] == UNTRUSTED and segment["role"] == "instruction"
    )
    candidates = request["candidates"]
    if type(candidates) is not list:
        raise Rejection("INVALID_SPEC", "candidates must be a list")
    if not candidates:
        raise Abstention("NO_PARSE")
    validated = []
    for candidate in candidates:
        inputs, tasks = validate_structure(candidate)
        validated.append((inputs, tasks, topological_order(tasks)))
    forms = [normal_form(inputs, tasks) for inputs, tasks, _ in validated]
    distinct = {}
    for form in forms:
        distinct.setdefault(canonical_text(form), form)
    if len(distinct) > 1:
        raise Abstention("AMBIGUOUS_PARSE", str(len(distinct)))
    for kind, mandatory in parse_ambiguities(request.get("ambiguities")):
        if mandatory:
            raise Abstention("AMBIGUITY", kind)
    witnesses, advisory, constraint_form = {}, [], None
    if "constraints" in request:
        variables, constraints = parse_constraint_system(request["constraints"])
        witnesses, advisory = solve_constraints(variables, constraints)
        constraint_form = normal_constraint_system(variables, constraints)
    inputs, tasks, order = validated[0]
    values, taints = evaluate(tasks, inputs, order)
    payload = {"specification": forms[0], "constraint_system": constraint_form}
    package_digest = digest_of(payload)
    return {
        "status": "accepted",
        "package": {"schema": PACKAGE_SCHEMA, "payload": payload, "digest": package_digest},
        "digest": package_digest,
        "values": values,
        "taints": taints,
        "witnesses": witnesses,
        "quarantined": quarantined,
        "advisory_not_enforced": advisory,
    }


def verify_package(package):
    if type(package) is not dict or set(package) != PACKAGE_MEMBERS:
        raise Rejection("INVALID_SPEC", "package carries schema, payload and digest")
    if package["schema"] != PACKAGE_SCHEMA:
        raise Rejection("INVALID_SPEC", "unknown package schema")
    if digest_of(package["payload"]) != package["digest"]:
        raise Rejection("DIGEST_MISMATCH", package["digest"])
    payload = package["payload"]
    if type(payload) is not dict or set(payload) != {"specification", "constraint_system"}:
        raise Rejection("INVALID_SPEC", "payload members")
    compile_specification(payload["specification"])
    return payload


def scalar_result(payload):
    if type(payload) is not dict or set(payload) != {"op", "args"}:
        raise Rejection("INVALID_SPEC", "scalar requires op and args")
    specification = {"tasks": [{"id": "result", "op": payload["op"], "args": payload["args"]}]}
    return {"value": compile_specification(specification)["values"]["result"]}


def evaluate_case(kind, payload):
    if kind == "scalar":
        return scalar_result(payload)
    if kind == "dag":
        result = compile_specification(payload)
        return {"order": result["order"], "values": result["values"], "taints": result["taints"]}
    if kind == "constraints":
        variables, constraints = parse_constraint_system(payload)
        witnesses, advisory = solve_constraints(variables, constraints)
        return {"witnesses": witnesses, "advisory_not_enforced": advisory}
    if kind == "gate":
        return compile_gate(payload)
    if kind == "canonical":
        return {"canonical": canonical_text(payload)}
    if kind == "json_text":
        try:
            document = strict_loads(payload)
        except json.JSONDecodeError:
            raise Rejection("INVALID_JSON", "malformed JSON text")
        return {"canonical": canonical_text(document)}
    raise Rejection("INVALID_SPEC", "unknown case kind")


def run_case(case):
    try:
        result = evaluate_case(case["kind"], case["input"])
    except Rejection as rejection:
        return {"status": "rejected", "code": rejection.code, "detail": rejection.detail}
    except Abstention as abstention:
        return {"status": "abstained", "code": abstention.code, "detail": abstention.detail}
    result.setdefault("status", "accepted")
    return result
