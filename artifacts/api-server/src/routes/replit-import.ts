import { Router, type IRouter, type Request, type Response } from "express";
import { importReplitTables, importStatus, importTokenAccepted } from "../lib/replitImport";

const router: IRouter = Router();

function requireImportToken(req: Request, res: Response): boolean {
  const header = req.header("x-import-token") ?? undefined;
  if (!importTokenAccepted(header)) {
    res.status(401).json({ error: "Import token rejected." });
    return false;
  }
  return true;
}

router.get("/admin/import-replit/status", async (req: Request, res: Response) => {
  if (!requireImportToken(req, res)) return;
  res.json(await importStatus());
});

router.post("/admin/import-replit", async (req: Request, res: Response) => {
  if (!requireImportToken(req, res)) return;
  const dryRun = req.body?.dryRun !== false;
  try {
    const result = await importReplitTables({ tables: req.body?.tables, dryRun });
    const failed = Object.values(result.tables).some((table) => table.errors.length > 0 && !table.errors.every((error) => error.startsWith("Skipped") || error === "Unknown table."));
    res.status(failed && !dryRun ? 400 : 200).json(result);
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : "Import failed." });
  }
});

export default router;
