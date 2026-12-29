# DropQR — QR File Sharing

DropQR lets guests and registered users upload a file, create a QR code, and share a stable download page. The QR code contains the app's share URL, never a local file path.

## Current MVP capabilities

- Guest file uploads and email/password accounts
- QR code generation for share links
- Public and password-protected downloads
- Optional share-link expiration
- Signed-in file library, link enable/disable, and file deletion
- Basic scan/download counters
- Responsive React web interface
- Installable PWA shell (offline support is limited to the app shell; uploads and downloads require a connection)

## Technology

- Node.js + TypeScript + Express 5
- React + TypeScript + Vite
- SQLite via better-sqlite3
- Local disk file storage
- QR generation via qrcode

## Requirements

- Node.js 22 or newer (use an active LTS release)
- npm 10 or newer

## Local development

1. Clone the repository and switch to the development branch:

   ```bash
   git clone https://github.com/Tanmoy-236/QR-Code-Generator-.git
   cd QR-Code-Generator-
   git checkout feat/mvp-foundation
   ```

2. Install workspace dependencies:

   ```bash
   npm install
   ```

3. Create the server environment file:

   ```bash
   cp .env.example server/.env
   ```

4. Start the API and web client:

   ```bash
   npm run dev
   ```

5. Open the Vite URL printed by the client (normally http://localhost:5173). The API health check is http://localhost:5000/api/health.

For local use, the example environment values are suitable. Do not use the example JWT secret in a public deployment.

## Environment variables

| Variable | Purpose |
|---|---|
| NODE_ENV | development or production |
| PORT | API listening port |
| APP_BASE_URL | Public web app origin used to construct QR share URLs |
| CLIENT_ORIGIN | Exact browser origin allowed by API CORS |
| DATABASE_PATH | SQLite database file path |
| UPLOAD_DIR | Persistent directory for uploaded files |
| MAX_FILE_SIZE_MB | Maximum size of one uploaded file |
| JWT_SECRET | Random secret, at least 32 characters in production |
| TRUST_PROXY | Set true only when behind a trusted reverse proxy |
| VITE_API_URL | API origin compiled into the frontend; leave empty for the local default |

Set `APP_BASE_URL` to the public frontend origin (for example, `https://files.example.com`) and `CLIENT_ORIGIN` to the browser origin. Set `VITE_API_URL` to the API origin if it is not served from the same origin.

## Production deployment checklist

- Use HTTPS for both frontend and API.
- Configure a random `JWT_SECRET` of at least 32 characters.
- Configure the public `APP_BASE_URL`, `CLIENT_ORIGIN`, and frontend `VITE_API_URL`.
- Use persistent storage for both `DATABASE_PATH` and `UPLOAD_DIR`; ephemeral container disks will lose user files.
- Back up the SQLite database and uploaded files together.
- Put the app behind a trusted reverse proxy; set `TRUST_PROXY=true` only if the proxy is configured correctly.
- Configure the web host to serve the SPA entry point for unknown frontend paths such as `/s/<token>`, while routing `/api/*` to the API.
- Do not expose the SQLite database or uploads directory as public static files.
- Review host-level storage quotas, backups, monitoring, and abuse controls before inviting public traffic.

## Build and tests

```bash
npm run build
npm test
```

The project is still under active development. A successful build and test run in the target deployment environment is required before treating it as production-ready.

## Privacy and safety

Anyone with a public share URL can download its file. Use password protection for sensitive files and share the password separately. Disabling a share link prevents future access through that link. Local storage means the service operator is responsible for protecting and backing up the server and its disk.
