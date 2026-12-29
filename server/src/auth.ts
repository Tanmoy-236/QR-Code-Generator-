import type { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";

const secret = process.env.JWT_SECRET || "development-only-change-this-secret";

export interface AuthUser { id: string; email: string }
declare global {
  namespace Express {
    interface Request { user?: AuthUser }
  }
}

export function signToken(user: AuthUser): string {
  return jwt.sign(user, secret, { expiresIn: "7d" });
}

export function optionalAuth(req: Request, _res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  const cookie = req.headers.cookie?.split(";").map(v => v.trim()).find(v => v.startsWith("qr_session="));
  const token = header?.startsWith("Bearer ") ? header.slice(7) : cookie?.slice("qr_session=".length);
  if (token) {
    try { req.user = jwt.verify(token, secret) as AuthUser; } catch { /* guest request */ }
  }
  next();
}

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  if (!req.user) return res.status(401).json({ error: "Sign in to access this resource." });
  next();
}
