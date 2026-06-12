import cron from "node-cron";
import app from "./app";
import { logger } from "./lib/logger";
import { runDiscovery } from "./lib/discoveryEngine";

const rawPort = process.env["PORT"];

if (!rawPort) {
  throw new Error(
    "PORT environment variable is required but was not provided.",
  );
}

const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

app.listen(port, (err) => {
  if (err) {
    logger.error({ err }, "Error listening on port");
    process.exit(1);
  }

  logger.info({ port }, "Server listening");

  // Auto-discovery engine: re-scan connected accounts for newly added
  // properties every 6 hours. Failures are isolated per connection so the
  // schedule keeps running across the whole portfolio.
  cron.schedule("0 */6 * * *", () => {
    runDiscovery().catch((err) => {
      logger.error({ err }, "Scheduled discovery scan failed");
    });
  });
  logger.info("Auto-discovery engine scheduled (every 6h)");
});
