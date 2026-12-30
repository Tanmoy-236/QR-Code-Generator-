const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const port = 53187;
const origin = `http://127.0.0.1:${port}`;
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "dropqr-test-"));
let server;
let cookie = "";

async function waitForServer() {
  for (let attempt = 0; attempt < 60; attempt++) {
    try {
      const response = await fetch(origin + "/api/health");
      if (response.ok) return;
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error("API server did not start in time.");
}

before(async () => {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) return;
  server = spawn(process.execPath, [require.resolve("tsx/cli"), "src/index.ts"], {
    cwd: path.resolve(__dirname, ".."),
    env: {
      ...process.env,
      NODE_ENV: "test",
      PORT: String(port),
      APP_BASE_URL: origin,
      CLIENT_ORIGIN: origin,
      DATABASE_PATH: path.join(temp, "test.sqlite"),
      UPLOAD_DIR: path.join(temp, "uploads"),
      JWT_SECRET: "dropqr-test-secret-which-is-long-enough-for-tests",
      MAX_FILE_SIZE_MB: "2"
    },
    stdio: "ignore"
  });
  await waitForServer();
});

after(async () => {
  if (server && server.exitCode === null) {
    server.kill("SIGTERM");
    await new Promise(resolve => server.once("exit", resolve));
  }
  fs.rmSync(temp, { recursive: true, force: true });
});

test("health, guest upload, protected share, account library and link controls", { skip: !process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY }, async () => {
  const health = await fetch(origin + "/api/health");
  assert.equal(health.status, 200);
  assert.equal((await health.json()).status, "ok");

  const form = new FormData();
  form.append("file", new Blob(["DropQR test document"], { type: "text/plain" }), "hello.txt");
  form.append("password", "file-pass-123");
  const uploadedResponse = await fetch(origin + "/api/files", { method: "POST", body: form });
  assert.equal(uploadedResponse.status, 201);
  const uploaded = await uploadedResponse.json();
  assert.equal(uploaded.share.protected, true);
  assert.ok(uploaded.share.url.endsWith("/s/" + uploaded.share.token));

  const qr = await fetch(origin + uploaded.qrUrl);
  assert.equal(qr.status, 200);
  assert.match(qr.headers.get("content-type") || "", /image\/png/);
  assert.equal((await qr.arrayBuffer()).byteLength > 100, true);

  const metadata = await fetch(origin + "/api/shares/" + uploaded.share.token);
  assert.equal(metadata.status, 200);
  assert.equal((await metadata.json()).protected, true);

  const wrongPassword = await fetch(origin + "/api/shares/" + uploaded.share.token + "/download", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: "wrong-password" })
  });
  assert.equal(wrongPassword.status, 401);

  const download = await fetch(origin + "/api/shares/" + uploaded.share.token + "/download", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: "file-pass-123" })
  });
  assert.equal(download.status, 200);
  assert.equal(await download.text(), "DropQR test document");
  assert.match(download.headers.get("content-disposition") || "", /attachment/);

  const publicForm = new FormData();
  publicForm.append("file", new Blob(["Public QR download"], { type: "text/plain" }), "public.txt");
  const publicUploadResponse = await fetch(origin + "/api/files", { method: "POST", body: publicForm });
  assert.equal(publicUploadResponse.status, 201);
  const publicUpload = await publicUploadResponse.json();
  assert.equal(publicUpload.share.protected, false);
  const publicDownload = await fetch(origin + "/api/shares/" + publicUpload.share.token + "/download", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  assert.equal(publicDownload.status, 200);
  assert.equal(await publicDownload.text(), "Public QR download");

  const registration = await fetch(origin + "/api/auth/register", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: "owner@example.test", password: "account-pass-123" })
  });
  assert.equal(registration.status, 201);
  cookie = (registration.headers.get("set-cookie") || "").split(";")[0];
  assert.ok(cookie.startsWith("qr_session="));

  const guestLibrary = await fetch(origin + "/api/files/mine", { headers: { cookie } });
  assert.equal(guestLibrary.status, 200);
  assert.deepEqual((await guestLibrary.json()).files, []);

  const ownForm = new FormData();
  ownForm.append("file", new Blob(["Owned file"], { type: "text/plain" }), "owned.txt");
  const ownUpload = await fetch(origin + "/api/files", { method: "POST", headers: { cookie }, body: ownForm });
  assert.equal(ownUpload.status, 201);
  const own = await ownUpload.json();

  const library = await fetch(origin + "/api/files/mine", { headers: { cookie } });
  assert.equal(library.status, 200);
  assert.equal((await library.json()).files.length, 1);

  const disable = await fetch(origin + "/api/shares/" + own.share.token, {
    method: "PATCH", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify({ active: false })
  });
  assert.equal(disable.status, 200);
  const disabledMetadata = await fetch(origin + "/api/shares/" + own.share.token);
  assert.equal(disabledMetadata.status, 404);

  const remove = await fetch(origin + "/api/files/" + own.file.id, { method: "DELETE", headers: { cookie } });
  assert.equal(remove.status, 200);
  const deletedMetadata = await fetch(origin + "/api/shares/" + own.share.token);
  assert.equal(deletedMetadata.status, 404);
});
