import "dotenv/config";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import multer from "multer";
import bcrypt from "bcryptjs";
import QRCode from "qrcode";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { db } from "./db";
import { optionalAuth, requireAuth, signToken } from "./auth";

const app = express();
const port = Number(process.env.PORT || 5000);
const baseUrl = (process.env.APP_BASE_URL || "http://localhost:5173").replace(/\/$/, "");
if (process.env.NODE_ENV === "production" && (!process.env.APP_BASE_URL || !process.env.CLIENT_ORIGIN)) throw new Error("APP_BASE_URL and CLIENT_ORIGIN must be configured in production.");
const uploadDir = path.resolve(process.env.UPLOAD_DIR || "./uploads");
const maxFileSize = Number(process.env.MAX_FILE_SIZE_MB || 25) * 1024 * 1024;
fs.mkdirSync(uploadDir, { recursive: true });

app.use(helmet({ crossOriginResourcePolicy: { policy: "cross-origin" } }));
const allowedOrigin = process.env.CLIENT_ORIGIN || "http://localhost:5173";
app.use(cors({ origin: allowedOrigin, credentials: true }));
app.use((req, res, next) => {
  if (!["GET", "HEAD", "OPTIONS"].includes(req.method) && req.headers.origin && req.headers.origin !== allowedOrigin) {
    return res.status(403).json({ error: "Request origin is not allowed." });
  }
  next();
});
app.use(express.json({ limit: "1mb" }));
app.use(optionalAuth);
app.use("/api", rateLimit({ windowMs: 15 * 60 * 1000, limit: 300, standardHeaders: "draft-8", legacyHeaders: false }));

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, uploadDir),
  filename: (_req, _file, cb) => cb(null, crypto.randomUUID())
});
const upload = multer({
  storage,
  limits: { fileSize: maxFileSize, files: 1 },
  fileFilter: (_req, file, cb) => {
    // Treat browser MIME types as hints only. Downloads are always attachment responses.
    if (!file.originalname || file.originalname.length > 240) return cb(new Error("Invalid filename."));
    cb(null, true);
  }
});

const now = () => new Date().toISOString();
const id = () => crypto.randomUUID();
const token = () => crypto.randomBytes(24).toString("base64url");
const publicShareUrl = (shareToken: string) => `${baseUrl}/s/${shareToken}`;

app.get("/api/health", (_req, res) => res.json({ status: "ok", service: "qr-file-sharing-api" }));

app.post("/api/auth/register", rateLimit({ windowMs: 60 * 60 * 1000, limit: 10 }), async (req, res) => {
  const email = String(req.body?.email || "").trim().toLowerCase();
  const password = String(req.body?.password || "");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254)
    return res.status(400).json({ error: "Enter a valid email address." });
  if (password.length < 10 || password.length > 128)
    return res.status(400).json({ error: "Password must be between 10 and 128 characters." });
  try {
    const userId = id();
    const hash = await bcrypt.hash(password, 12);
    db.prepare("INSERT INTO users (id,email,password_hash,created_at) VALUES (?,?,?,?)").run(userId,email,hash,now());
    const session = signToken({ id: userId, email });
    res.cookie("qr_session", session, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", maxAge: 7*24*60*60*1000, path: "/" });
    res.status(201).json({ user: { id: userId, email } });
  } catch (error: any) {
    if (String(error?.code).includes("SQLITE_CONSTRAINT")) return res.status(409).json({ error: "An account with this email already exists." });
    res.status(500).json({ error: "Could not create account." });
  }
});

app.post("/api/auth/login", rateLimit({ windowMs: 15 * 60 * 1000, limit: 10 }), async (req, res) => {
  const email = String(req.body?.email || "").trim().toLowerCase();
  const password = String(req.body?.password || "");
  const user = db.prepare("SELECT id,email,password_hash FROM users WHERE email = ?").get(email) as any;
  if (!user || !(await bcrypt.compare(password, user.password_hash))) return res.status(401).json({ error: "Email or password is incorrect." });
  const session = signToken({ id: user.id, email: user.email });
  res.cookie("qr_session", session, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", maxAge: 7*24*60*60*1000, path: "/" });
  res.json({ user: { id: user.id, email: user.email } });
});

app.post("/api/auth/logout", (_req, res) => {
  res.clearCookie("qr_session", { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/" });
  res.json({ ok: true });
});

app.get("/api/auth/me", (req, res) => res.json({ user: req.user || null }));

app.post("/api/files", rateLimit({ windowMs: 60 * 60 * 1000, limit: 10, standardHeaders: "draft-8", legacyHeaders: false, message: { error: "Upload limit reached. Please try again later." } }), upload.single("file"), (req, res) => {
  if (!req.file) return res.status(400).json({ error: "Choose a file to upload." });
  if (!req.user) {
    const recent = db.prepare("SELECT COUNT(*) AS total FROM files WHERE owner_user_id IS NULL AND created_at >= ?").get(new Date(Date.now() - 86400000).toISOString()) as { total: number };
    if (recent.total >= 100) { fs.unlinkSync(req.file.path); return res.status(429).json({ error: "Guest upload limit reached. Please try again tomorrow or sign in." }); }
  }
  const fileId = id();
  const shareToken = token();
  const password = String(req.body?.password || "");
  const expiresInDays = req.body?.expiresInDays ? Number(req.body.expiresInDays) : null;
  if (password && (password.length < 4 || password.length > 128)) {
    fs.unlinkSync(req.file.path);
    return res.status(400).json({ error: "Share password must be between 4 and 128 characters." });
  }
  if (expiresInDays !== null && (!Number.isInteger(expiresInDays) || expiresInDays < 1 || expiresInDays > 365)) {
    fs.unlinkSync(req.file.path);
    return res.status(400).json({ error: "Expiration must be between 1 and 365 days." });
  }
  const expiresAt = expiresInDays ? new Date(Date.now() + expiresInDays * 86400000).toISOString() : null;
  const createdAt = now();
  const tx = db.transaction(() => {
    db.prepare("INSERT INTO files (id,owner_user_id,original_name,stored_name,mime_type,size_bytes,created_at) VALUES (?,?,?,?,?,?,?)")
      .run(fileId, req.user?.id || null, path.basename(req.file!.originalname).replace(/[\\\\/]/g, "_"), req.file!.filename, req.file!.mimetype || "application/octet-stream", req.file!.size, createdAt);
    db.prepare("INSERT INTO shares (id,file_id,token,password_hash,expires_at,created_at) VALUES (?,?,?,?,?,?)")
      .run(id(), fileId, shareToken, password ? bcrypt.hashSync(password, 12) : null, expiresAt, createdAt);
  });
  try { tx(); } catch { fs.unlinkSync(req.file.path); return res.status(500).json({ error: "Could not save file metadata." }); }
  res.status(201).json({
    file: { id: fileId, name: path.basename(req.file.originalname).replace(/[\\\\/]/g, "_"), size: req.file.size, mimeType: req.file.mimetype },
    share: { url: publicShareUrl(shareToken), token: shareToken, protected: Boolean(password), expiresAt },
    qrUrl: `/api/shares/${shareToken}/qr`
  });
});

app.get("/api/shares/:token", (req, res) => {
  const share = db.prepare(`SELECT s.token,s.password_hash,s.expires_at,s.is_active,f.original_name,f.size_bytes,f.mime_type
    FROM shares s JOIN files f ON f.id=s.file_id WHERE s.token=?`).get(req.params.token) as any;
  if (!share || !share.is_active || (share.expires_at && Date.parse(share.expires_at) <= Date.now()))
    return res.status(404).json({ error: "This share link is unavailable or has expired." });
  db.prepare("UPDATE shares SET scan_count=scan_count+1 WHERE token=?").run(req.params.token);
  res.json({ name: share.original_name, size: share.size_bytes, mimeType: share.mime_type, protected: Boolean(share.password_hash), expiresAt: share.expires_at });
});

app.post("/api/shares/:token/download", rateLimit({ windowMs: 15 * 60 * 1000, limit: 30 }), async (req, res) => {
  const share = db.prepare(`SELECT s.*,f.original_name,f.stored_name FROM shares s JOIN files f ON f.id=s.file_id WHERE s.token=?`).get(req.params.token) as any;
  if (!share || !share.is_active || (share.expires_at && Date.parse(share.expires_at) <= Date.now()))
    return res.status(404).json({ error: "This share link is unavailable or has expired." });
  if (share.password_hash && !(await bcrypt.compare(String(req.body?.password || ""), share.password_hash)))
    return res.status(401).json({ error: "Incorrect password." });
  const filePath = path.join(uploadDir, share.stored_name);
  if (!fs.existsSync(filePath)) return res.status(410).json({ error: "The stored file is no longer available." });
  db.prepare("UPDATE shares SET download_count=download_count+1 WHERE id=?").run(share.id);
  res.download(filePath, share.original_name);
});

app.get("/api/shares/:token/qr", async (req, res) => {
  const share = db.prepare("SELECT token,is_active,expires_at FROM shares WHERE token=?").get(req.params.token) as any;
  if (!share || !share.is_active || (share.expires_at && Date.parse(share.expires_at) <= Date.now()))
    return res.status(404).json({ error: "This share link is unavailable or has expired." });
  try {
    const png = await QRCode.toBuffer(publicShareUrl(share.token), { type: "png", width: 640, margin: 2, errorCorrectionLevel: "H" });
    res.type("png").send(png);
  } catch { res.status(500).json({ error: "Could not generate QR code." }); }
});

app.get("/api/files/mine", requireAuth, (req, res) => {
  const rows = db.prepare(`SELECT f.id,f.original_name AS name,f.size_bytes AS size,f.mime_type AS mimeType,f.created_at AS createdAt,
      s.token,s.expires_at AS expiresAt,s.is_active AS active,s.scan_count AS scans,s.download_count AS downloads,
      CASE WHEN s.password_hash IS NULL THEN 0 ELSE 1 END AS protected
    FROM files f JOIN shares s ON s.file_id=f.id WHERE f.owner_user_id=? ORDER BY f.created_at DESC`).all(req.user!.id);
  res.json({ files: rows.map((row: any) => ({ ...row, active: Boolean(row.active), protected: Boolean(row.protected), url: publicShareUrl(row.token) })) });
});

app.patch("/api/shares/:token", requireAuth, (req, res) => {
  const share = db.prepare("SELECT s.id,f.owner_user_id FROM shares s JOIN files f ON f.id=s.file_id WHERE s.token=?").get(req.params.token) as any;
  if (!share || share.owner_user_id !== req.user!.id) return res.status(404).json({ error: "Share not found." });
  const active = req.body?.active;
  if (typeof active !== "boolean") return res.status(400).json({ error: "Provide active as true or false." });
  db.prepare("UPDATE shares SET is_active=? WHERE id=?").run(active ? 1 : 0, share.id);
  res.json({ ok: true });
});

app.delete("/api/files/:id", requireAuth, (req, res) => {
  const file = db.prepare("SELECT id,stored_name FROM files WHERE id=? AND owner_user_id=?").get(req.params.id, req.user!.id) as any;
  if (!file) return res.status(404).json({ error: "File not found." });
  db.prepare("DELETE FROM files WHERE id=?").run(file.id);
  const filePath = path.join(uploadDir, file.stored_name);
  if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  res.json({ ok: true });
});

app.use((error: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  if (error instanceof multer.MulterError && error.code === "LIMIT_FILE_SIZE") return res.status(413).json({ error: `File exceeds the ${process.env.MAX_FILE_SIZE_MB || 25} MB limit.` });
  if (error instanceof multer.MulterError) return res.status(400).json({ error: "Upload rejected." });
  res.status(500).json({ error: "An unexpected server error occurred." });
});

function cleanupExpiredShares() {
  const timestamp = now();
  const orphaned = db.transaction(() => {
    db.prepare("DELETE FROM shares WHERE expires_at IS NOT NULL AND expires_at <= ?").run(timestamp);
    const files = db.prepare("SELECT f.id, f.stored_name FROM files f LEFT JOIN shares s ON s.file_id=f.id WHERE s.id IS NULL").all() as Array<{ id: string; stored_name: string }>;
    db.prepare("DELETE FROM files WHERE id IN (SELECT f.id FROM files f LEFT JOIN shares s ON s.file_id=f.id WHERE s.id IS NULL)").run();
    return files;
  })();
  for (const file of orphaned) {
    const storedPath = path.join(uploadDir, file.stored_name);
    try { fs.unlinkSync(storedPath); } catch (error: any) {
      if (error?.code !== "ENOENT") console.error("Could not remove expired upload:", file.id, error);
    }
  }
}

cleanupExpiredShares();
const cleanupTimer = setInterval(cleanupExpiredShares, 60 * 60 * 1000);
cleanupTimer.unref();

app.listen(port, () => console.log(`QR File Sharing API listening on http://localhost:${port}`));
