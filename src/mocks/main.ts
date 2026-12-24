import { readFileSync } from "node:fs";
import { parseStrictJson } from "../canonical/jcs.js";
import type { ExecutionPackage } from "../objects/types.js";
import { createMockServices } from "./server.js";

const port = Number(process.env.AQC_MOCK_PORT ?? 8788);
const host = process.env.AQC_MOCK_HOST ?? "127.0.0.1";
const mocks = createMockServices();
if (process.env.AQC_MOCK_FIXTURE) {
  const json = readFileSync(process.env.AQC_MOCK_FIXTURE, "utf8");
  mocks.expectPackage(parseStrictJson(json, {maxBytes:8388608, maxDepth:64, maxValues:200000}) as ExecutionPackage);
}
mocks.server.listen(port, host, () => process.stdout.write(JSON.stringify({ msg: "synthetic mock services listening", url: `http://${host}:${port}` }) + "\n"));
const stop = () => mocks.close().then(() => process.exit(0));
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
