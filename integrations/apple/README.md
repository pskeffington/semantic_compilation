# Apple FM Chat integration

Research-only connectivity demonstration, observed 2026-12-24 on macOS ARM64. P01 remains a compiler, not an execution or release authority.

## Installation

Prerequisites: Apple Intelligence with the `fm` CLI, Python 3, Node.js >=22.13.0, and the local compiler checkout.

```sh
cd "$HOME/GitHub/semantic_compilation"
npm ci
npm run build
mkdir -p integrations/apple
```

The demonstration gateway.py and adapter.py are tracked in integrations/apple/ as of commit [c880fce](https://github.com/pskeffington/semantic_compilation/commit/c880fce5d270e99c55babdda00d11dc7ac9b5ac7). Use the checked-out files.

Start the gateway in a dedicated terminal:

```sh
python3 integrations/apple/gateway.py
```

In another terminal:

```sh
curl -fsS http://127.0.0.1:8788/health
curl -fsS http://127.0.0.1:8788/v1/models
fm config add model-provider aqc http://127.0.0.1:8788/v1
fm chat --model-provider aqc --model aqc-local
```

If the provider is already registered at that URL, skip the add command. No default provider change is required.

## Linkage

FM Chat → loopback Chat Completions gateway (:8788) → P01 compiler CLI → sealed package integrity check → diagnostic response.

The compiler HTTP service (:8787) and Apple inference service (:1976) are separate interfaces. The diagnostic path does not require Apple inference. Future inference may use an explicitly selected upstream Apple system model, without routing back through the gateway. P02 owns execution routing and P03 owns independent verification and release.

## Observed demonstration

Input: is 109123 prime ?

```text
AQC backend connected.
P01 compilation: sealed
Package integrity: verified
Atomic tasks: 1
SHA-256: d3cd0e5c1d198b8a47ab3143b91c9a1df699b87d7dd05ebef0708fd528bee463
Mode: connectivity demonstration; no AI inference or semantic correctness verification performed.
```

Source: maintainer-supplied live terminal output, 2026-12-24. Exact local source revision and adapter/gateway hashes were not supplied. Connectivity is observed PASS, not independent reproduction or formal milestone acceptance. No primality result was returned.

## Next pass

The gateway and adapter are now tracked. Record native smoke tests against the tracked revision and confirm sensitive-content screening, then implement functional inference and deterministic mathematical routing without removing diagnostic mode. Keep the gateway bound to loopback. No P02/P03 qualification or release authority is implied.

## A05 opt-in inference

Keep the default diagnostic mode for regression. Stop the existing gateway before starting another on port 8788. Start the Apple inference service in a separate terminal with the system provider explicitly selected:

```sh
fm serve --host 127.0.0.1 --port 1976 --model-provider system
```

Then from the repository root:

```sh
python3 -m unittest discover -s integrations/apple -p 'test_*.py'
python3 integrations/apple/gateway.py --mode inference
```

Use the existing FM Chat provider registration. Test a standalone text query. The gateway returns task outputs labeled EXECUTED_UNVERIFIED. It uses only the latest user message, not full conversation context, and buffers results before SSE delivery. P02 routing and P03 verification are not integrated. Native tests and upstream CLI compatibility remain pending. To revert to diagnostic behavior, restart without --mode inference.
