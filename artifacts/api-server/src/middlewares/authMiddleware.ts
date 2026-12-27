import { type Request, type Response, type NextFunction } from "express";
import type { AuthUser } from "@workspace/api-zod";
import { clearSession, getSessionId, getSession } from "../lib/auth";
import { db, usersTable } from "@workspace/db";
import { eq } from "drizzle-orm";

declare global {
  namespace Express {
    interface User extends AuthUser {}

    interface Request {
      isAuthenticated(): this is AuthedRequest;
      user?: User | undefined;
    }

    export interface AuthedRequest {
      user: User;
    }
  }
}

export async function authMiddleware(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  req.isAuthenticated = function (this: Request) {
    return this.user != null;
  } as Request["isAuthenticated"];

  try {
    const sid = getSessionId(req);
    if (!sid) {
      next();
      return;
    }

    const session = await getSession(sid);
    if (!session?.user?.id) {
      await clearSession(res, sid);
      next();
      return;
    }

    // Always check live account status: even a concurrent login cannot retain
    // access after a manager archives the account.
    const [account] = await db.select({ archivedAt: usersTable.archivedAt }).from(usersTable)
      .where(eq(usersTable.id, session.user.id));
    if (!account || account.archivedAt) {
      await clearSession(res, sid);
      next();
      return;
    }
    req.user = session.user;
    next();
  } catch (error) {
    next(error);
  }
}
