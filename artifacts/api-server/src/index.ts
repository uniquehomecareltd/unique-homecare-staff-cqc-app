import app from "./app";
import { logger } from "./lib/logger";
import { runStartupTasks } from "./lib/startup";
import { startKlo37CarePlanRecoveryBackground } from "./lib/klo37CarePlanRecovery";

const rawPort = process.env["PORT"] || "8080";
const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

runStartupTasks().then(() => {
  app.listen(port, (err) => {
    if (err) {
      logger.error({ err }, "Error listening on port");
      process.exit(1);
    }

    logger.info({ port }, "Server listening");
    startKlo37CarePlanRecoveryBackground();
  });
}).catch((err) => {
  logger.error({ err }, "Startup failed");
  process.exit(1);
});
