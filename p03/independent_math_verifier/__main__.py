import argparse
import sys

from independent_math_verifier.codec import Rejection, dump_canonical, parse_document
from independent_math_verifier.verifier import REGISTRY_PATH, load_registry, verify_claims, verify_report


def read_document(path: str) -> object:
    with open(path, "rb") as handle:
        return parse_document(handle.read())


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(prog="independent_math_verifier")
    parser.add_argument("command", choices=["verify", "verify-claims"])
    parser.add_argument("--source", required=True)
    parser.add_argument("--spec")
    parser.add_argument("--report")
    parser.add_argument("--claims")
    parser.add_argument("--registry", default=REGISTRY_PATH)
    parser.add_argument("--out", required=True)
    arguments = parser.parse_args(argv)
    try:
        registry = load_registry(arguments.registry)
        source = read_document(arguments.source)
        if arguments.command == "verify":
            record = verify_report(source, read_document(arguments.spec), read_document(arguments.report), registry)
        else:
            record = verify_claims(source, read_document(arguments.claims), registry)
    except (Rejection, OSError, TypeError) as error:
        code = error.code if isinstance(error, Rejection) else "INPUT_ERROR"
        sys.stdout.write(dump_canonical({"status": "rejected", "code": code}).decode("utf-8"))
        return 2
    with open(arguments.out, "wb") as handle:
        handle.write(dump_canonical(record))
    sys.stdout.write(dump_canonical({"status": "verified", "decision": record["release"]["decision"], "failures": len(record["failures"])}).decode("utf-8"))
    return 0 if record["release"]["decision"] == "AUTHORIZED" else 3


if __name__ == "__main__":
    sys.exit(main())
