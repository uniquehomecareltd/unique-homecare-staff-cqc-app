import app from "./app";
import { logger } from "./lib/logger";
import { runStartupTasks } from "./lib/startup";
import { startKlo37CarePlanRecoveryBackground } from "./lib/klo37CarePlanRecovery";

export default app;

let started: Promise<void> | null = null;
export function ensureStarted(): Promise<void> {
  started ??= runStartupTasks().then(() => {
    startKlo37CarePlanRecoveryBackground();
  });
  return started;
}

if (process.env.HOMECARE_SERVERLESS !== "1") {
  const rawPort = process.env["PORT"] || "8080";
  const port = Number(rawPort);

  if (Number.isNaN(port) || port <= 0) {
    throw new Error(`Invalid PORT value: "${rawPort}"`);
  }

  ensureStarted().then(() => {
    app.listen(port, (err) => {
      if (err) {
        logger.error({ err }, "Error listening on port");
        process.exit(1);
      }

      logger.info({ port }, "Server listening");
    });
  }).catch((err) => {
    logger.error({ err }, "Startup failed");
    process.exit(1);
  });
}
