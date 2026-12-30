import "dotenv/config";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import multer from "multer";
import bcrypt from "bcryptjs";
import QRCode from "qrcode";
import crypto from "node:crypto";
import { supabase, storageBucket } from "./db";
import { optionalAuth, requireAuth, signToken } from "./auth";

const app = express();
const port = Number(process.env.PORT || 5000);
const baseUrl = (process.env.APP_BASE_URL || "http://localhost:5173").replace(/\/$/, "");
const allowedOrigin = process.env.CLIENT_ORIGIN || "http://localhost:5173";
const maxFileSize = Number(process.env.MAX_FILE_SIZE_MB || 25) * 1024 * 1024;
if (process.env.NODE_ENV === "production" && (!process.env.APP_BASE_URL || !process.env.CLIENT_ORIGIN)) throw new Error("APP_BASE_URL and CLIENT_ORIGIN must be configured in production.");

app.set("trust proxy", 1);
app.use(helmet({ crossOriginResourcePolicy: { policy: "cross-origin" } }));
app.use(cors({ origin: allowedOrigin, credentials: true }));
app.use((req, res, next) => {
  if (!["GET", "HEAD", "OPTIONS"].includes(req.method) && req.headers.origin && req.headers.origin !== allowedOrigin) return res.status(403).json({ error: "Request origin is not allowed." });
  next();
});
app.use(express.json({ limit: "1mb" }));
app.use(optionalAuth);
app.use("/api", rateLimit({ windowMs: 900000, limit: 300, standardHeaders: "draft-8", legacyHeaders: false }));

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: maxFileSize, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (!file.originalname || file.originalname.length > 240) return cb(new Error("Invalid filename."));
    cb(null, true);
  }
});
const now = () => new Date().toISOString();
const id = () => crypto.randomUUID();
const makeToken = () => crypto.randomBytes(24).toString("base64url");
const shareUrl = (value: string) => baseUrl + "/s/" + value;
const safeName = (value: string) => value.replace(/[\\/\0-\x1f]/g, "_").slice(0, 240) || "download";

app.get("/api/health", async (_req, res) => {
  const { error } = await supabase.from("users").select("id").limit(1);
  if (error) return res.status(503).json({ status: "error", database: "unavailable" });
  res.json({ status: "ok", service: "dropqr-api", database: "connected" });
});

app.post("/api/auth/register", rateLimit({ windowMs: 3600000, limit: 10 }), async (req, res) => {
  const email = String(req.body?.email || "").trim().toLowerCase();
  const password = String(req.body?.password || "");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return res.status(400).json({ error: "Enter a valid email address." });
  if (password.length < 10 || password.length > 128) return res.status(400).json({ error: "Password must be between 10 and 128 characters." });
  const userId = id();
  const { error } = await supabase.from("users").insert({ id: userId, email, password_hash: await bcrypt.hash(password, 12) });
  if (error) {
    if (error.code === "23505") return res.status(409).json({ error: "An account with this email already exists." });
    console.error("Registration failed:", error.message);
    return res.status(500).json({ error: "Could not create account." });
  }
  res.cookie("qr_session", signToken({ id: userId, email }), { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", maxAge: 604800000, path: "/" });
  res.status(201).json({ user: { id: userId, email } });
});

app.post("/api/auth/login", rateLimit({ windowMs: 900000, limit: 10 }), async (req, res) => {
  const email = String(req.body?.email || "").trim().toLowerCase();
  const password = String(req.body?.password || "");
  const { data: user, error } = await supabase.from("users").select("id,email,password_hash").eq("email", email).maybeSingle();
  if (error) return res.status(500).json({ error: "Could not sign in." });
  if (!user || !(await bcrypt.compare(password, user.password_hash))) return res.status(401).json({ error: "Email or password is incorrect." });
  res.cookie("qr_session", signToken({ id: user.id, email: user.email }), { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", maxAge: 604800000, path: "/" });
  res.json({ user: { id: user.id, email: user.email } });
});

app.post("/api/auth/logout", (_req, res) => {
  res.clearCookie("qr_session", { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/" });
  res.json({ ok: true });
});
app.get("/api/auth/me", (req, res) => res.json({ user: req.user || null }));

app.post("/api/files", rateLimit({ windowMs: 3600000, limit: 10, standardHeaders: "draft-8", legacyHeaders: false }), upload.single("file"), async (req, res) => {
  const file = req.file;
  if (!file) return res.status(400).json({ error: "Choose a file to upload." });
  const password = String(req.body?.password || "");
  const days = req.body?.expiresInDays ? Number(req.body.expiresInDays) : null;
  if (password && (password.length < 4 || password.length > 128)) return res.status(400).json({ error: "Share password must be between 4 and 128 characters." });
  if (days !== null && (!Number.isInteger(days) || days < 1 || days > 365)) return res.status(400).json({ error: "Expiration must be between 1 and 365 days." });
  if (!req.user) {
    const { count, error } = await supabase.from("files").select("id", { count: "exact", head: true }).is("owner_user_id", null).gte("created_at", new Date(Date.now() - 86400000).toISOString());
    if (error) return res.status(503).json({ error: "Upload service is temporarily unavailable." });
    if ((count || 0) >= 100) return res.status(429).json({ error: "Guest upload limit reached. Please try again tomorrow or sign in." });
  }
  const fileId = id();
  const storedName = fileId + "/" + id();
  const shareToken = makeToken();
  const originalName = safeName(file.originalname);
  const createdAt = now();
  const expiresAt = days ? new Date(Date.now() + days * 86400000).toISOString() : null;
  const { error: storageError } = await supabase.storage.from(storageBucket).upload(storedName, file.buffer, { contentType: file.mimetype || "application/octet-stream", upsert: false });
  if (storageError) {
    console.error("Storage upload failed:", storageError.message);
    return res.status(502).json({ error: "Could not store the uploaded file. Please try again." });
  }
  const { error: fileError } = await supabase.from("files").insert({
    id: fileId, owner_user_id: req.user?.id || null, original_name: originalName,
    stored_name: storedName, mime_type: file.mimetype || "application/octet-stream", size_bytes: file.size, created_at: createdAt
  });
  if (fileError) {
    await supabase.storage.from(storageBucket).remove([storedName]);
    console.error("File metadata insert failed:", fileError.message);
    return res.status(500).json({ error: "Could not save file metadata." });
  }
  const { error: shareError } = await supabase.from("shares").insert({
    id: id(), file_id: fileId, token: shareToken, password_hash: password ? await bcrypt.hash(password, 12) : null,
    expires_at: expiresAt, created_at: createdAt
  });
  if (shareError) {
    await supabase.from("files").delete().eq("id", fileId);
    await supabase.storage.from(storageBucket).remove([storedName]);
    console.error("Share insert failed:", shareError.message);
    return res.status(500).json({ error: "Could not create the share link." });
  }
  res.status(201).json({
    file: { id: fileId, name: originalName, size: file.size, mimeType: file.mimetype },
    share: { url: shareUrl(shareToken), token: shareToken, protected: Boolean(password), expiresAt },
    qrUrl: "/api/shares/" + shareToken + "/qr"
  });
});

app.get("/api/shares/:token", async (req, res) => {
  const { data: share, error } = await supabase.from("shares").select("token,password_hash,expires_at,is_active,scan_count,files!inner(original_name,size_bytes,mime_type)").eq("token", req.params.token).maybeSingle();
  if (error) return res.status(503).json({ error: "Could not load this share." });
  if (!share || !share.is_active || (share.expires_at && Date.parse(share.expires_at) <= Date.now())) return res.status(404).json({ error: "This share link is unavailable or has expired." });
  const file = share.files as any;
  await supabase.from("shares").update({ scan_count: (share.scan_count || 0) + 1 }).eq("token", req.params.token);
  res.json({ name: file.original_name, size: Number(file.size_bytes), mimeType: file.mime_type, protected: Boolean(share.password_hash), expiresAt: share.expires_at });
});

app.post("/api/shares/:token/download", rateLimit({ windowMs: 900000, limit: 30 }), async (req, res) => {
  const { data: share, error } = await supabase.from("shares").select("id,password_hash,expires_at,is_active,download_count,files!inner(original_name,stored_name,mime_type)").eq("token", req.params.token).maybeSingle();
  if (error) return res.status(503).json({ error: "Could not load this share." });
  if (!share || !share.is_active || (share.expires_at && Date.parse(share.expires_at) <= Date.now())) return res.status(404).json({ error: "This share link is unavailable or has expired." });
  if (share.password_hash && !(await bcrypt.compare(String(req.body?.password || ""), share.password_hash))) return res.status(401).json({ error: "Incorrect password." });
  const file = share.files as any;
  const { data: blob, error: downloadError } = await supabase.storage.from(storageBucket).download(file.stored_name);
  if (downloadError || !blob) return res.status(410).json({ error: "The stored file is no longer available." });
  await supabase.from("shares").update({ download_count: (share.download_count || 0) + 1 }).eq("id", share.id);
  res.type(file.mime_type || "application/octet-stream").attachment(file.original_name).send(Buffer.from(await blob.arrayBuffer()));
});

app.get("/api/shares/:token/qr", async (req, res) => {
  const { data: share, error } = await supabase.from("shares").select("token,is_active,expires_at").eq("token", req.params.token).maybeSingle();
  if (error) return res.status(503).json({ error: "Could not load this share." });
  if (!share || !share.is_active || (share.expires_at && Date.parse(share.expires_at) <= Date.now())) return res.status(404).json({ error: "This share link is unavailable or has expired." });
  try { res.type("png").send(await QRCode.toBuffer(shareUrl(share.token), { type: "png", width: 640, margin: 2, errorCorrectionLevel: "H" })); }
  catch { res.status(500).json({ error: "Could not generate QR code." }); }
});

app.get("/api/files/mine", requireAuth, async (req, res) => {
  const { data, error } = await supabase.from("files").select("id,original_name,size_bytes,mime_type,created_at,shares!inner(token,expires_at,is_active,scan_count,download_count,password_hash)").eq("owner_user_id", req.user!.id).order("created_at", { ascending: false });
  if (error) return res.status(503).json({ error: "Could not load your files." });
  const files = (data || []).map((row: any) => {
    const share = Array.isArray(row.shares) ? row.shares[0] : row.shares;
    return { id: row.id, name: row.original_name, size: Number(row.size_bytes), mimeType: row.mime_type, createdAt: row.created_at,
      token: share.token, expiresAt: share.expires_at, active: share.is_active, scans: share.scan_count, downloads: share.download_count,
      protected: Boolean(share.password_hash), url: shareUrl(share.token) };
  });
  res.json({ files });
});

app.patch("/api/shares/:token", requireAuth, async (req, res) => {
  if (typeof req.body?.active !== "boolean") return res.status(400).json({ error: "Provide active as true or false." });
  const { data: share, error } = await supabase.from("shares").select("id,files!inner(owner_user_id)").eq("token", req.params.token).maybeSingle();
  if (error) return res.status(503).json({ error: "Could not update this share." });
  if (!share || (share.files as any).owner_user_id !== req.user!.id) return res.status(404).json({ error: "Share not found." });
  const { error: updateError } = await supabase.from("shares").update({ is_active: req.body.active }).eq("id", share.id);
  if (updateError) return res.status(500).json({ error: "Could not update this share." });
  res.json({ ok: true });
});

app.delete("/api/files/:id", requireAuth, async (req, res) => {
  const { data: file, error } = await supabase.from("files").select("id,stored_name").eq("id", req.params.id).eq("owner_user_id", req.user!.id).maybeSingle();
  if (error) return res.status(503).json({ error: "Could not delete this file." });
  if (!file) return res.status(404).json({ error: "File not found." });
  const { error: deleteError } = await supabase.from("files").delete().eq("id", file.id);
  if (deleteError) return res.status(500).json({ error: "Could not delete this file." });
  const { error: storageError } = await supabase.storage.from(storageBucket).remove([file.stored_name]);
  if (storageError) console.error("Storage cleanup failed:", storageError.message);
  res.json({ ok: true });
});

app.use((error: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  if (error instanceof multer.MulterError && error.code === "LIMIT_FILE_SIZE") return res.status(413).json({ error: "File exceeds the " + (process.env.MAX_FILE_SIZE_MB || 25) + " MB limit." });
  if (error instanceof multer.MulterError) return res.status(400).json({ error: "Upload rejected." });
  console.error("Unhandled API error:", error);
  res.status(500).json({ error: "An unexpected server error occurred." });
});

app.listen(port, () => console.log("DropQR API listening on port " + port));
