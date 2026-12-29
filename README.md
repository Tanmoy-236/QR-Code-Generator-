# QR File Sharing

A personal-use file sharing application that lets guests and registered users upload files, generate QR codes, and share secure download links.

## Product direction

- Guest uploads and registered accounts
- Public and password-protected downloads
- QR codes point to stable application URLs, never directly to temporary storage URLs
- Static QR codes for fixed files and dynamic QR codes for replaceable file targets
- Local disk storage for the first release, behind a storage adapter so cloud storage can be added later

## Planned stack

- Frontend: React + TypeScript
- Backend: Node.js + TypeScript + Express
- Database: SQLite for the first release
- File storage: local disk for development / self-hosted deployment
- QR generation: server-generated QR images

## MVP scope

1. Upload files as a guest or authenticated user
2. Generate a QR code and stable public share URL
3. Open a download page by scanning the QR code
4. Optional password protection and expiration
5. Manage owned files and QR links when signed in
6. Basic download and scan counts

## Important deployment note

A locally stored file is only downloadable while the server is running and reachable from the internet. For public sharing, deploy the application to an internet-accessible host and configure a persistent storage directory. Do not expose a personal computer or private network directly without appropriate network and security controls.

## Status

Project initialized. Implementation will be added incrementally with tests and setup instructions.