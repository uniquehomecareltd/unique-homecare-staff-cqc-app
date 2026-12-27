import { Router, type IRouter } from "express";
import { HealthCheckResponse } from "@workspace/api-zod";
import { pool } from "@workspace/db";

const router: IRouter = Router();

router.get("/healthz", (_req, res) => {
  const data = HealthCheckResponse.parse({ status: "ok" });
  res.json(data);
});

router.get("/healthz/db", async (_req, res) => {
  try {
    await pool.query("select 1");
    const tables = await pool.query<{ name: string; present: boolean }>(`
      select name, to_regclass('public.' || name) is not null as present
      from unnest(array['users','sessions','login_attempt_windows']) as name
    `);
    res.json({
      connected: true,
      tables: Object.fromEntries(tables.rows.map((row) => [row.name, row.present])),
    });
  } catch (error) {
    const reason = error instanceof Error ? error.message : "unknown error";
    res.status(503).json({
      connected: false,
      error: reason.replace(/postgres(?:ql)?:\/\/\S+/gi, "[database]").slice(0, 240),
    });
  }
});

router.get("/features", (_req, res) => {
  const ai = Boolean(
    process.env.AI_INTEGRATIONS_OPENAI_API_KEY?.trim() || process.env.OPENAI_API_KEY?.trim(),
  );
  const email = Boolean(process.env.RESEND_API_KEY?.trim());
  res.json({ ai, email });
});

export default router;
