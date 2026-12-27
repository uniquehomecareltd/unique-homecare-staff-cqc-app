import { type NextFunction, type Request, type Response } from "express";
import { db, usersTable } from "@workspace/db";
import { asc, eq, inArray } from "drizzle-orm";

export async function managerOnly(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  if (!req.isAuthenticated()) {
    res.status(401).json({ error: "Not authenticated." });
    return;
  }

  const [user] = await db.select({ role: usersTable.role, archivedAt: usersTable.archivedAt }).from(usersTable)
    .where(eq(usersTable.id, req.user.id));
  if (user?.role !== "admin" || user.archivedAt) {
    res.status(403).json({ error: "Manager access required." });
    return;
  }

  next();
}

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

// Keep authorization and privileged account writes in the same transaction.
// A demotion either commits before this check, or waits until the write commits.
// Callers must include every existing user they will write in targetUserIds.
// Lock the complete set in database ID order before checking the actor's role:
// actor-first locking deadlocks when two managers update each other.
export async function managerTransaction<T>(
  req: Request,
  res: Response,
  work: (tx: Transaction) => Promise<T>,
  targetUserIds: string[] = [],
): Promise<{ value: T } | null> {
  const result = await db.transaction(async (tx) => {
    const lockedUsers = await tx.select({ id: usersTable.id, role: usersTable.role, archivedAt: usersTable.archivedAt }).from(usersTable)
      .where(inArray(usersTable.id, [...new Set([req.user!.id, ...targetUserIds])]))
      .orderBy(asc(usersTable.id)).for("update");
    const actor = lockedUsers.find((user) => user.id === req.user!.id);
    if (actor?.role !== "admin" || actor.archivedAt) return null;
    return { value: await work(tx) };
  });
  if (!result) res.status(403).json({ error: "Manager access required." });
  return result;
}