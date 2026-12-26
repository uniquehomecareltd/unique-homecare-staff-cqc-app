import type { Request, Response, NextFunction } from "express";
import { db, usersTable } from "@workspace/db";
import { eq } from "drizzle-orm";
export type PortalTx = Parameters<Parameters<typeof db.transaction>[0]>[0];
export class PortalError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
export function requireValue(value: unknown, message: string): asserts value {
  if (!value) throw new PortalError(400, message);
}
export function portalId(value: unknown) {
  const n = typeof value === "string" && /^[1-9]\d*$/.test(value) ? Number(value) : value;
  if (typeof n !== "number" || !Number.isSafeInteger(n) || n < 1) throw new PortalError(400, "Invalid record ID.");
  return n;
}
export async function portalActor(tx: PortalTx, req: Request) {
  if (!req.isAuthenticated() || !req.user) throw new PortalError(401, "Please sign in.");
  const [actor] = await tx.select().from(usersTable).where(eq(usersTable.id, req.user.id)).for("share");
  if (!actor || actor.archivedAt || !["staff", "admin"].includes(actor.role)) throw new PortalError(403, "Access unavailable.");
  if (actor.forcePasswordChange === "true") throw new PortalError(403, "Choose your personal PIN before opening personnel records.");
  return actor;
}
export const portalHandler = (work: (req: Request, res: Response) => Promise<void>) =>
  async (req: Request, res: Response, next: NextFunction) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    try { await work(req, res); }
    catch (e) {
      if (e instanceof PortalError) { res.status(e.status).json({ error: e.message }); return; }
      // Never include response bodies, health text, token headers or SQL parameters in logs.
      req.log?.error({ errorType: e instanceof Error ? e.name : "unknown" }, "Personnel request failed");
      res.status(500).json({ error: "Unable to complete this request. Your changes may not have been saved; retry safely." });
    }
  };
export function publishedPortalUrl(path = "/staff-portal") {
  const base = process.env.PUBLIC_APP_URL?.trim();
  if (!base) return path;
  const u = new URL(base);
  const local = u.hostname === "127.0.0.1" || u.hostname === "localhost";
  if (u.protocol !== "https:" && !(local && u.protocol === "http:")) {
    throw new PortalError(503, "The published portal address must use HTTPS.");
  }
  return new URL(path, u).toString();
}
