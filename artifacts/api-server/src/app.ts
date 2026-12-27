import express, { type Express, type NextFunction, type Request, type Response } from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import pinoHttp from "pino-http";
import path from "node:path";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { authMiddleware } from "./middlewares/authMiddleware";
import router from "./routes";
import { logger } from "./lib/logger";
import { privacyPolicyHtml } from "./privacyPolicyHtml"; // KLO93PRIVACY
import { consumeDirectUpload } from "./lib/localObjectStore";
import { objectStorageClient } from "./lib/objectStorage";
import { registerImportPage } from "./routes/replit-import-page";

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
app.put(
  "/api/storage/direct/:token",
  express.raw({ type: "*/*", limit: "12mb" }),
  async (req: Request, res: Response) => {
    const token = Array.isArray(req.params.token) ? req.params.token[0] : req.params.token;
    const pending = token ? consumeDirectUpload(token) : null;
    if (!pending) {
      res.status(404).json({ error: "Upload URL is invalid or has expired." });
      return;
    }
    const bytes = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body ?? []);
    if (!bytes.length) {
      res.status(400).json({ error: "Empty upload." });
      return;
    }
    try {
      const file = objectStorageClient.bucket(pending.bucketName).file(pending.objectName);
      await file.save(bytes, {
        resumable: false,
        contentType: typeof req.headers["content-type"] === "string" ? req.headers["content-type"] : "application/octet-stream",
      });
      res.status(200).json({ ok: true });
    } catch (error) {
      req.log?.error({ err: error }, "Direct upload failed");
      res.status(500).json({ error: "Failed to store upload" });
    }
  },
);
app.use("/api/admin/import-replit", (req, res, next) => {
  if (req.method === "POST" && (req.path === "/file" || req.path === "/file/")) {
    express.raw({ type: "*/*", limit: "32mb" })(req, res, next);
    return;
  }
  if (req.method === "POST") {
    express.json({ limit: "32mb" })(req, res, next);
    return;
  }
  next();
});
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// KLO93PRIVACY: public staff-app privacy policy, before the auth gate.
app.get(["/privacy", "/privacy/"], (_req: Request, res: Response) => {
  res.status(200).type("html").send(privacyPolicyHtml);
});

app.use(authMiddleware);

registerImportPage(app);

app.use("/api", router);

function frontendDistDir(): string | null {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(here, "../../homecare-cqc/dist/public"),
    path.resolve(process.cwd(), "artifacts/homecare-cqc/dist/public"),
    path.resolve(process.cwd(), "public"),
    path.resolve(process.cwd(), "dist/public"),
  ];
  return candidates.find((dir) => existsSync(path.join(dir, "index.html"))) ?? null;
}

const publicDir = frontendDistDir();
if (publicDir) {
  app.use(express.static(publicDir, {
    index: false,
    fallthrough: true,
    setHeaders(res, filePath) {
      if (filePath.endsWith("index.html")) res.setHeader("Cache-Control", "no-store");
    },
  }));
  app.get(/^(?!\/api\/|\/admin\/import-replit).*/, (req: Request, res: Response, next: NextFunction) => {
    if (req.method !== "GET" && req.method !== "HEAD") {
      next();
      return;
    }
    res.sendFile(path.join(publicDir, "index.html"));
  });
}
app.use((error: unknown, req: Request, res: Response, next: NextFunction) => {
  if (res.headersSent) {
    next(error);
    return;
  }
  const reason = error instanceof Error ? error.message : "unknown error";
  const stage = req.path.startsWith("/api/") ? "request" : "page";
  res.status(500).json({
    error: reason.replace(/postgres(?:ql)?:\/\/\S+/gi, "[database]").slice(0, 240),
    stage,
  });
});

// Do not log or echo parser/database errors for sensitive client requests.
app.use(/^\/api\/(?:clients|client-profiles|staff-portal|recruitment-access|personnel-files)(?:\/|$)/, (error: unknown, _req: Request, res: Response, _next: NextFunction) => {
  const status = typeof error === "object" && error !== null && "status" in error &&
    (error.status === 400 || error.status === 413) ? error.status : 500;
  res.status(status).json({ error: status === 413 ? "Client request too large." :
    status === 400 ? "Invalid client request." : "Unable to process client request." });
});

export default app;
