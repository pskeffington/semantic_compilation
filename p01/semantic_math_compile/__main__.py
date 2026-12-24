import argparse
import os
import sys

from semantic_math_compile.codec import Rejection, dump_canonical, parse_document
from semantic_math_compile.compiler import REGISTRY_PATH, compile_request, load_registry


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(prog="semantic_math_compile")
    parser.add_argument("--request", required=True)
    parser.add_argument("--registry", default=REGISTRY_PATH)
    parser.add_argument("--out-dir", required=True)
    arguments = parser.parse_args(argv)
    try:
        with open(arguments.request, "rb") as handle:
            request = parse_document(handle.read())
        result = compile_request(request, load_registry(arguments.registry))
    except Rejection as rejection:
        sys.stdout.write(dump_canonical({"status": "rejected", "code": rejection.code, "detail": rejection.detail}).decode("utf-8"))
        return 2
    os.makedirs(arguments.out_dir, exist_ok=True)
    for name, value in (("source-record.json", result["source_record"]), ("spec.json", result["spec"])):
        with open(os.path.join(arguments.out_dir, name), "wb") as handle:
            handle.write(dump_canonical(value))
    sys.stdout.write(dump_canonical({"status": "accepted", "spec_digest": result["spec_digest"]}).decode("utf-8"))
    return 0


if __name__ == "__main__":
    sys.exit(main())
