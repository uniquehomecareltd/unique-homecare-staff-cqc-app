import { Router, type IRouter } from "express";
import { eq, sql } from "drizzle-orm";
import { db, domainsTable, kloesTable } from "@workspace/db";
import { GetDomainParams } from "@workspace/api-zod";
import { managerOnly } from "../middlewares/managerOnly";

const router: IRouter = Router();
router.use("/domains", managerOnly);

router.get("/domains", async (_req, res): Promise<void> => {
  const domains = await db.select().from(domainsTable).orderBy(domainsTable.id);

  const result = await Promise.all(
    domains.map(async (domain) => {
      const kloes = await db
        .select({ rating: kloesTable.rating })
        .from(kloesTable)
        .where(eq(kloesTable.domainId, domain.id));

      const kloeCount = kloes.length;
      const redCount = kloes.filter((k) => k.rating === "Inadequate").length;
      const amberCount = kloes.filter((k) => k.rating === "Requires Improvement").length;
      const greenCount = kloes.filter(
        (k) => k.rating === "Good" || k.rating === "Outstanding"
      ).length;

      return { ...domain, kloeCount, redCount, amberCount, greenCount };
    })
  );

  res.json(result);
});

router.get("/domains/:id", async (req, res): Promise<void> => {
  const raw = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const parsed = GetDomainParams.safeParse({ id: raw });
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }

  const [domain] = await db
    .select()
    .from(domainsTable)
    .where(eq(domainsTable.id, parsed.data.id));

  if (!domain) {
    res.status(404).json({ error: "Domain not found" });
    return;
  }

  const kloes = await db
    .select({ rating: kloesTable.rating })
    .from(kloesTable)
    .where(eq(kloesTable.domainId, domain.id));

  const kloeCount = kloes.length;
  const redCount = kloes.filter((k) => k.rating === "Inadequate").length;
  const amberCount = kloes.filter((k) => k.rating === "Requires Improvement").length;
  const greenCount = kloes.filter(
    (k) => k.rating === "Good" || k.rating === "Outstanding"
  ).length;

  res.json({ ...domain, kloeCount, redCount, amberCount, greenCount });
});

export default router;
