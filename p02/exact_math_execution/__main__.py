import argparse
import sys

from exact_math_execution.codec import Rejection, digest_of, dump_canonical, parse_document
from exact_math_execution.executor import REGISTRY_PATH, execute_specification, load_registry


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(prog="exact_math_execution")
    parser.add_argument("command", choices=["execute"])
    parser.add_argument("--spec", required=True)
    parser.add_argument("--registry", default=REGISTRY_PATH)
    parser.add_argument("--out", required=True)
    arguments = parser.parse_args(argv)
    try:
        with open(arguments.spec, "rb") as handle:
            spec = parse_document(handle.read())
        report = execute_specification(spec, load_registry(arguments.registry))
    except Rejection as rejection:
        sys.stdout.write(dump_canonical({"status": "rejected", "code": rejection.code, "detail": rejection.detail}).decode("utf-8"))
        return 2
    with open(arguments.out, "wb") as handle:
        handle.write(dump_canonical(report))
    sys.stdout.write(dump_canonical({"status": "executed", "report_digest": digest_of(report)}).decode("utf-8"))
    return 0


if __name__ == "__main__":
    sys.exit(main())
