import { useEffect, useRef, useState } from "react";
import { CloudUpload, FileText, Image as ImageIcon, Link2, LockKeyhole, QrCode, ShieldCheck, Download, Copy, LogIn, LogOut, Trash2, X, Check, LoaderCircle, Files, Sparkles } from "lucide-react";

const API = import.meta.env.VITE_API_URL || "http://localhost:5000";
type User = { id: string; email: string };
type Uploaded = { file: { id: string; name: string; size: number }; share: { url: string; token: string; protected: boolean; expiresAt: string | null }; qrUrl: string };
type Owned = { id: string; name: string; size: number; mimeType: string; createdAt: string; token: string; expiresAt: string | null; active: boolean; scans: number; downloads: number; protected: boolean; url: string };

function prettySize(bytes: number) { return bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(0)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`; }
type SharedFile = { name: string; size: number; mimeType: string; protected: boolean; expiresAt: string | null };

function SharePage() {
  const token = window.location.pathname.split("/")[2] || "";
  const [shared, setShared] = useState<SharedFile | null>(null);
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(true);
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let cancelled = false;
    fetch(API + "/api/shares/" + encodeURIComponent(token))
      .then(async response => { const data = await response.json(); if (!response.ok) throw new Error(data.error || "This share link is unavailable."); if (!cancelled) setShared(data); })
      .catch(e => { if (!cancelled) setError(e instanceof Error ? e.message : "Could not load this share."); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [token]);
  async function download() {
    setDownloading(true); setError("");
    try {
      const response = await fetch(API + "/api/shares/" + encodeURIComponent(token) + "/download", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password }) });
      if (!response.ok) { const data = await response.json().catch(() => ({})); throw new Error(data.error || "Download failed. Please try again."); }
      const objectUrl = URL.createObjectURL(await response.blob());
      const anchor = document.createElement("a"); anchor.href = objectUrl; anchor.download = shared?.name || "download"; document.body.appendChild(anchor); anchor.click(); anchor.remove(); window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    } catch (e) { setError(e instanceof Error ? e.message : "Download failed."); }
    finally { setDownloading(false); }
  }
  return <main className="share-shell">
    <header className="share-header"><a className="brand" href="/"><span className="brand-mark"><QrCode size={22}/></span><span>drop<span className="brand-accent">qr</span></span></a><span className="share-secure"><ShieldCheck size={15}/> Secure file sharing</span></header>
    <section className="share-card"><div className="share-icon"><FileText size={27}/></div>
      {loading ? <><h1>Opening your file…</h1><p className="share-description">Please wait while we check this share link.</p></> : shared ? <>
        <span className="share-eyebrow">A FILE HAS BEEN SHARED WITH YOU</span><h1>Ready to download</h1><p className="share-description">Someone shared a file with you using DropQR.</p>
        <div className="shared-file"><FileText size={21}/><div><strong>{shared.name}</strong><span>{prettySize(shared.size)} · {shared.mimeType || "File"}</span></div></div>
        {shared.protected && <label className="field-label share-password">This file is password protected<input type="password" autoFocus value={password} onChange={e => setPassword(e.target.value)} placeholder="Enter the download password" onKeyDown={e => { if (e.key === "Enter") void download(); }}/></label>}
        {shared.expiresAt && <p className="share-expiry">Link expires {new Date(shared.expiresAt).toLocaleString()}</p>}
        {error && <div className="error">{error}</div>}
        <button className="primary-button share-download" onClick={download} disabled={downloading || (shared.protected && !password)}>{downloading ? <><LoaderCircle className="spin" size={18}/> Preparing download…</> : <><Download size={18}/> Download file</>}</button>
        <p className="share-footnote"><ShieldCheck size={14}/> Your download is delivered securely. The storage location is never exposed.</p>
      </> : <><span className="share-eyebrow">SHARE LINK UNAVAILABLE</span><h1>We can't open this file</h1><p className="share-description">{error || "This link may have expired or been disabled by its owner."}</p><a className="secondary-button share-home" href="/">Go to DropQR</a></>}</section>
    <footer className="share-footer"><span>drop<span className="brand-accent">qr</span></span><span>Share simply. Scan securely.</span></footer>
  </main>;
}
function HomeApp() {
  const [user, setUser] = useState<User | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [password, setPassword] = useState("");
  const [expiry, setExpiry] = useState("never");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [uploaded, setUploaded] = useState<Uploaded | null>(null);
  const [owned, setOwned] = useState<Owned[]>([]);
  const [authOpen, setAuthOpen] = useState(false);
  const [authMode, setAuthMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [authPassword, setAuthPassword] = useState("");
  const [copied, setCopied] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  async function request(path: string, init: RequestInit = {}) {
    const response = await fetch(API + path, { ...init, credentials: "include", headers: { ...(init.body instanceof FormData ? {} : { "Content-Type": "application/json" }), ...init.headers } });
    const contentType = response.headers.get("content-type") || "";
    if (!response.ok) { const body = contentType.includes("json") ? await response.json() : {}; throw new Error(body.error || "Something went wrong. Please try again."); }
    return contentType.includes("json") ? response.json() : response;
  }
  async function refresh() {
    try { const data = await request("/api/auth/me"); setUser(data.user); if (data.user) { const list = await request("/api/files/mine"); setOwned(list.files); } }
    catch { setUser(null); setOwned([]); }
  }
  useEffect(() => { void refresh(); }, []);

  async function upload() {
    if (!file) return;
    setBusy(true); setError(""); setUploaded(null);
    try {
      const form = new FormData(); form.append("file", file);
      if (password) form.append("password", password);
      if (expiry !== "never") form.append("expiresInDays", expiry);
      const result = await request("/api/files", { method: "POST", body: form });
      setUploaded(result); setFile(null); setPassword(""); setExpiry("never"); await refresh();
    } catch (e) { setError(e instanceof Error ? e.message : "Upload failed."); }
    finally { setBusy(false); }
  }
  async function authenticate() {
    setBusy(true); setError("");
    try {
      const data = await request(`/api/auth/${authMode}`, { method: "POST", body: JSON.stringify({ email, password: authPassword }) });
      setUser(data.user); setAuthOpen(false); setAuthPassword(""); const list = await request("/api/files/mine"); setOwned(list.files);
    } catch (e) { setError(e instanceof Error ? e.message : "Authentication failed."); }
    finally { setBusy(false); }
  }
  async function logout() { await request("/api/auth/logout", { method: "POST" }); setUser(null); setOwned([]); }
  async function copyLink(url: string) { await navigator.clipboard.writeText(url); setCopied(true); window.setTimeout(() => setCopied(false), 1800); }
  async function toggleShare(token: string, active: boolean) {
    try { await request(`/api/shares/${token}`, { method: "PATCH", body: JSON.stringify({ active: !active }) }); await refresh(); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not update share."); }
  }
  async function deleteFile(id: string) {
    if (!window.confirm("Delete this file and permanently disable its QR link?")) return;
    try { await request(`/api/files/${id}`, { method: "DELETE" }); await refresh(); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not delete file."); }
  }

  return <main className="shell">
    <header className="topbar">
      <a className="brand" href="#"><span className="brand-mark"><QrCode size={22}/></span><span>drop<span className="brand-accent">qr</span></span></a>
      <nav><a href="#how">How it works</a><a href="#security">Security</a></nav>
      {user ? <div className="account"><span className="avatar">{user.email[0].toUpperCase()}</span><span className="account-email">{user.email}</span><button className="icon-button" onClick={logout} title="Sign out"><LogOut size={17}/></button></div> : <button className="signin" onClick={() => { setAuthMode("login"); setAuthOpen(true); }}><LogIn size={16}/> Sign in</button>}
    </header>

    <section className="hero">
      <div className="eyebrow"><Sparkles size={14}/> SIMPLE FILE SHARING</div>
      <h1>Your files.<br/><span>One scan away.</span></h1>
      <p className="hero-copy">Upload a document, photo, or any file. Get a QR code that takes anyone straight to its download page.</p>
    </section>

    <section className="workspace">
      <div className="upload-card">
        <div className="card-heading"><div><h2>Share a file</h2><p>No account needed to get started.</p></div><span className="step-icon"><CloudUpload size={21}/></span></div>
        <button className={file ? "dropzone selected" : "dropzone"} onClick={() => inputRef.current?.click()} onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); if (e.dataTransfer.files[0]) setFile(e.dataTransfer.files[0]); }}>
          <input ref={inputRef} type="file" hidden onChange={e => setFile(e.target.files?.[0] || null)}/>
          <span className="upload-icon"><CloudUpload size={25}/></span>
          <strong>{file ? file.name : "Drop your file here"}</strong>
          <span>{file ? prettySize(file.size) : "or click to browse from your device"}</span>
          {!file && <small>Maximum file size: 25 MB</small>}
        </button>
        <div className="options">
          <label className="field-label"><span><LockKeyhole size={15}/> Password protection <em>Optional</em></span>
            <input type="password" value={password} onChange={e => setPassword(e.target.value)} placeholder="Add a download password" minLength={4} maxLength={128}/>
          </label>
          <label className="field-label"><span>Link expiration</span>
            <select value={expiry} onChange={e => setExpiry(e.target.value)}><option value="never">Never expires</option><option value="1">After 1 day</option><option value="7">After 7 days</option><option value="30">After 30 days</option><option value="90">After 90 days</option></select>
          </label>
        </div>
        {error && <div className="error">{error}</div>}
        <button className="primary-button" disabled={!file || busy} onClick={upload}>{busy ? <><LoaderCircle className="spin" size={18}/> Uploading…</> : <><QrCode size={18}/> Generate my QR code</>}</button>
        <p className="guest-note"><ShieldCheck size={14}/> Guest upload · No sign-up required</p>
      </div>

      <aside className="side-panel">
        {uploaded ? <div className="result-card">
          <div className="success-mark"><Check size={20}/></div><h3>Your QR code is ready</h3><p>Scan it with any phone camera to open the download page.</p>
          <div className="qr-frame"><img src={`${API}${uploaded.qrUrl}`} alt="QR code for your uploaded file"/></div>
          <strong className="file-result-name">{uploaded.file.name}</strong>
          <div className="share-url">{uploaded.share.url}</div>
          <button className="secondary-button" onClick={() => void copyLink(uploaded.share.url)}>{copied ? <Check size={16}/> : <Copy size={16}/>} {copied ? "Copied" : "Copy share link"}</button>
          <a className="text-link" href={`${API}${uploaded.qrUrl}`} download="dropqr-code.png">Download QR image</a>
          {uploaded.share.protected && <small className="protected-note"><LockKeyhole size={13}/> Password protected</small>}
        </div> : <div className="preview-card">
          <div className="preview-top"><span>YOUR QR PREVIEW</span><span className="live-dot"/> </div>
          <div className="qr-placeholder"><QrCode size={108} strokeWidth={1.2}/><span>Your QR appears here</span></div>
          <div className="preview-footer"><span><FileText size={15}/> Any file type</span><span><ImageIcon size={15}/> Scan to download</span></div>
        </div>}
        <div className="trust-line"><ShieldCheck size={17}/><span>Private by design. Your files are delivered as downloads.</span></div>
      </aside>
    </section>

    {user && <section className="library">
      <div className="section-heading"><div><span className="eyebrow">YOUR SPACE</span><h2>My shared files</h2></div><span className="count-pill">{owned.length} files</span></div>
      {owned.length === 0 ? <div className="empty-state"><Files size={25}/><strong>No files yet</strong><span>Your uploads will appear here.</span></div> : <div className="file-list">{owned.map(item => <article className="file-row" key={item.id}>
        <span className="file-type"><FileText size={19}/></span><div className="file-info"><strong>{item.name}</strong><span>{prettySize(item.size)} · {item.scans} scans · {item.downloads} downloads {item.protected ? "· Protected" : ""}</span></div>
        <button className="icon-button" title="Copy link" onClick={() => void copyLink(item.url)}><Copy size={16}/></button>
        <button className="icon-button" title={item.active ? "Disable link" : "Enable link"} onClick={() => void toggleShare(item.token, item.active)}><Link2 size={16}/></button>
        <button className="icon-button danger" title="Delete file" onClick={() => void deleteFile(item.id)}><Trash2 size={16}/></button>
      </article>)}</div>}
    </section>}

    <section className="how-section" id="how"><div className="eyebrow">MADE TO BE EASY</div><h2>From upload to download<br/>in three simple steps.</h2><div className="steps">
      <div><span>01</span><CloudUpload size={23}/><h3>Upload</h3><p>Choose a document, image, or any file from your device.</p></div>
      <div><span>02</span><QrCode size={23}/><h3>Get your QR</h3><p>We create a unique QR code linked to your file's share page.</p></div>
      <div><span>03</span><Download size={23}/><h3>Share & download</h3><p>Anyone who scans it can access the file, with a password if you set one.</p></div>
    </div></section>

    <section className="security-section" id="security"><ShieldCheck size={24}/><div><h3>Built with sensible safeguards</h3><p>Private file names, random share links, optional passwords, upload limits, and expiring links. Download links never expose the server's storage path.</p></div></section>
    <footer><a className="brand" href="#"><span className="brand-mark"><QrCode size={18}/></span><span>drop<span className="brand-accent">qr</span></span></a><span>Share simply. Scan securely.</span></footer>

    {authOpen && <div className="modal-backdrop" onClick={() => setAuthOpen(false)}><div className="modal" onClick={e => e.stopPropagation()}><button className="modal-close" onClick={() => setAuthOpen(false)}><X size={18}/></button><div className="brand-mark modal-mark"><QrCode size={22}/></div><h2>{authMode === "login" ? "Welcome back" : "Create your account"}</h2><p>{authMode === "login" ? "Sign in to manage your shared files." : "Save and manage your uploads in one place."}</p>
      <label className="field-label">Email address<input type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="you@example.com"/></label>
      <label className="field-label">Password<input type="password" value={authPassword} onChange={e => setAuthPassword(e.target.value)} placeholder="At least 10 characters"/></label>
      {error && <div className="error">{error}</div>}
      <button className="primary-button" disabled={busy || !email || !authPassword} onClick={authenticate}>{busy ? "Please wait…" : authMode === "login" ? "Sign in" : "Create account"}</button>
      <button className="switch-auth" onClick={() => setAuthMode(authMode === "login" ? "register" : "login")}>{authMode === "login" ? "New here? Create an account" : "Already registered? Sign in"}</button>
    </div></div>}
  </main>;
}
export default function App() { return window.location.pathname.startsWith("/s/") ? <SharePage /> : <HomeApp />; }
