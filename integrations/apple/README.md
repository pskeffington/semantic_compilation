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

Place the previously supplied demonstration gateway.py and adapter.py in integrations/apple/. These locally tested files are not yet tracked on main. Do not substitute an unrelated implementation and claim the same qualification.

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

Track the exact local gateway and adapter after sensitive-content review, record source hashes and native smoke tests, then implement functional inference and deterministic mathematical routing without removing diagnostic mode. Keep the gateway bound to loopback. No P02/P03 qualification or release authority is implied.
