import { loadConfig } from "../config/env.js";
import { Logger } from "./log.js";
import { createService } from "./server.js";

const config = loadConfig();
const logger = new Logger(config.logLevel);
const service = createService(config, { logger });

service.server.listen(config.port, config.host, () => {
  const address = service.server.address();
  const port = typeof address === "object" && address ? address.port : config.port;
  logger.info("atomic-query-compiler listening", { url: `http://${config.host}:${port}`, db: config.dbPath === ":memory:" ? ":memory:" : "file", pid: process.pid });
});

let stopping = false;
const shutdown = (signal: string) => {
  if (stopping) return;
  stopping = true;
  logger.info("shutdown requested", { signal });
  const force = setTimeout(() => process.exit(1), 10000);
  force.unref();
  service.close().then(() => {
    logger.info("shutdown complete");
    process.exit(0);
  });
};

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
