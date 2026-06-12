import { Request, Response, NextFunction } from "express";
import { getAuth } from "@clerk/express";
import { db, usersTable } from "@workspace/db";
import { eq } from "drizzle-orm";

declare global {
  namespace Express {
    interface Request {
      userId?: number;
      userRole?: string;
      userEmail?: string;
      clerkUserId?: string;
    }
  }
}

export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  const auth = getAuth(req);
  const clerkUserId = auth?.userId;

  if (!clerkUserId) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }

  req.clerkUserId = clerkUserId;

  const user = await db.query.usersTable.findFirst({
    where: eq(usersTable.clerkId, clerkUserId),
  });

  if (!user) {
    res.status(403).json({ error: "Access denied. Please contact your administrator." });
    return;
  }

  req.userId = user.id;
  req.userRole = user.role;
  req.userEmail = user.email;
  next();
}

export function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  if (req.userRole !== "admin") {
    res.status(403).json({ error: "Admin access required" });
    return;
  }
  next();
}

export function requireAnalyst(req: Request, res: Response, next: NextFunction): void {
  if (req.userRole !== "admin" && req.userRole !== "analyst") {
    res.status(403).json({ error: "Admin or analyst access required" });
    return;
  }
  next();
}
