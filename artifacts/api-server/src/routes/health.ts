import { Router, type IRouter } from "express";
import { HealthCheckResponse } from "@workspace/api-zod";

const router: IRouter = Router();

router.get("/healthz", (_req, res) => {
  const data = HealthCheckResponse.parse({ status: "ok" });
  res.json(data);
});

router.get("/features", (_req, res) => {
  const ai = Boolean(
    process.env.AI_INTEGRATIONS_OPENAI_API_KEY?.trim() || process.env.OPENAI_API_KEY?.trim(),
  );
  const email = Boolean(process.env.RESEND_API_KEY?.trim());
  res.json({ ai, email });
});

export default router;
