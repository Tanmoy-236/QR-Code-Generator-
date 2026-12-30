# DropQR — QR File Sharing

DropQR lets guests and registered users upload a file, create a QR code, and share a stable download page. QR codes contain a DropQR share URL, never a storage path.

## MVP features

- Guest uploads and email/password accounts
- QR codes and shareable download pages
- Public or password-protected downloads
- Optional expiration (up to 365 days)
- Signed-in file library, link enable/disable, and deletion
- Scan/download counters
- Responsive React web interface and installable PWA shell

## Stack

- React, TypeScript and Vite
- Node.js, TypeScript and Express
- Supabase Postgres and private Supabase Storage
- QR generation with qrcode

## Local development

1. Install Node.js 22+ and npm.
2. Clone the repository and check out `feat/supabase-storage`.
3. Run `npm install` from the repository root.
4. Copy `server/.env.example` to `server/.env`.
5. Fill in Supabase URL and the server-only service-role key, and set a random JWT secret (32+ characters).
6. Run `npm run dev` and open http://localhost:5173.

Never put the Supabase service-role key in frontend environment variables, source control, or chat. It belongs only in the backend host's secret environment settings.

## Supabase setup

Run `supabase/migrations/202612300001_dropqr_schema.sql` once in the Supabase SQL Editor. It creates the database tables and a private `dropqr-files` bucket. Keep the bucket private.

## Environment variables

| Variable | Purpose |
|---|---|
| `NODE_ENV` | Set to `production` on the hosted API |
| `PORT` | API port (Render supplies this automatically) |
| `APP_BASE_URL` | Public Vercel frontend origin used in QR links |
| `CLIENT_ORIGIN` | Exact public frontend origin |
| `JWT_SECRET` | Random secret, at least 32 characters |
| `SUPABASE_URL` | Supabase project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-only service-role key |
| `SUPABASE_STORAGE_BUCKET` | Defaults to `dropqr-files` |
| `MAX_FILE_SIZE_MB` | Maximum upload size; default 25 MB |

## Free-host deployment outline

- Deploy the repository's Render blueprint using `render.yaml` (backend root directory: `server`).
- Add `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` to Render's environment settings.
- Set `APP_BASE_URL` and `CLIENT_ORIGIN` to the Vercel frontend URL.
- Deploy the `client` directory as the Vercel project root. The Vercel rewrite proxies `/api/*` to the Render service, so browser cookies remain same-origin.
- Confirm the actual Render service hostname and update `client/vercel.json` if it differs from `dropqr-api.onrender.com`.

Free hosting is subject to provider quotas, sleeping/pausing policies, and storage/bandwidth limits. Do not treat it as unlimited or guaranteed permanent storage.

## Build and tests

```bash
npm install
npm run build
npm test
```

The API integration test runs when Supabase environment variables are provided; otherwise it is skipped. A deployment must be smoke-tested with a real upload and download before it is considered ready.

## Privacy

Anyone with a public share URL can download that file. Use password protection for sensitive files and send the password separately. The Supabase bucket is private; downloads are served through the API, which checks share status and expiry.
