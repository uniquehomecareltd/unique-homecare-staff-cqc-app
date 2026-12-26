import express, { type Express, type NextFunction, type Request, type Response } from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import pinoHttp from "pino-http";
import { authMiddleware } from "./middlewares/authMiddleware";
import router from "./routes";
import { logger } from "./lib/logger";
import { privacyPolicyHtml } from "./privacyPolicyHtml"; // KLO93PRIVACY

const app: Express = express();

app.use(
  pinoHttp({
    logger,
    serializers: {
      req(req) {
        return {
          id: req.id,
          method: req.method,
          // Shared form links carry their credential in the path; never log it.
          url: req.url?.split("?")[0].replace(/(\/shared-client-forms\/)[^/]+/, "$1[token]"),
        };
      },
      res(res) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  }),
);
app.use(cors({ credentials: true, origin: true }));
app.use(cookieParser());
app.use("/api/clients", (_req: Request, res: Response, next: NextFunction) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});
app.use("/api/client-profiles", (_req: Request, res: Response, next: NextFunction) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});
app.use("/api/clients", express.json({ limit: "256kb" }));
app.use("/api/client-profiles", express.json({ limit: "256kb" }));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// KLO93PRIVACY: public staff-app privacy policy, before the auth gate.
app.get(["/privacy", "/privacy/"], (_req: Request, res: Response) => {
  res.status(200).type("html").send(privacyPolicyHtml);
});

app.use(authMiddleware);

app.use("/api", router);
// Do not log or echo parser/database errors for sensitive client requests.
app.use(/^\/api\/(?:clients|client-profiles|staff-portal|recruitment-access|personnel-files)(?:\/|$)/, (error: unknown, _req: Request, res: Response, _next: NextFunction) => {
  const status = typeof error === "object" && error !== null && "status" in error &&
    (error.status === 400 || error.status === 413) ? error.status : 500;
  res.status(status).json({ error: status === 413 ? "Client request too large." :
    status === 400 ? "Invalid client request." : "Unable to process client request." });
});

export default app;
