import json
import os
import sys

sys.path.insert(0, os.environ["P02_SRC"])
from adaptive_harness.canonical import canonicalize, parse_strict

texts = json.loads(sys.stdin.read())
results = []
for text in texts:
    try:
        results.append({"ok": True, "canonical": canonicalize(parse_strict(text))})
    except Exception as error:
        results.append({"ok": False, "error": type(error).__name__ + ": " + str(error)})
sys.stdout.write(json.dumps(results))
