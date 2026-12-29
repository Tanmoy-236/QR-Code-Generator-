import type { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";

const secret = process.env.JWT_SECRET || (process.env.NODE_ENV === "production" ? "" : "development-only-change-this-secret");
if (!secret || (process.env.NODE_ENV === "production" && secret.length < 32)) {
  throw new Error("JWT_SECRET must be set to a random value of at least 32 characters in production.");
}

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
  let cookieToken: string | undefined;
  try { cookieToken = cookie ? decodeURIComponent(cookie.slice("qr_session=".length)) : undefined; } catch { cookieToken = undefined; }
  const token = header?.startsWith("Bearer ") ? header.slice(7) : cookieToken;
  if (token) {
    try { req.user = jwt.verify(token, secret) as AuthUser; } catch { /* guest request */ }
  }
  next();
}

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  if (!req.user) return res.status(401).json({ error: "Sign in to access this resource." });
  next();
}
