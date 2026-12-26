# Security and privacy

## Reporting a vulnerability

Please do not open a public issue for security problems. [Report them privately on GitHub](https://github.com/drubb/matryo/security/advisories/new) instead, with the version you use (shown at the bottom of the settings) and the steps to reproduce the problem. Only the maintainers can see the report.

Fixes are published in a new release, so check first whether the problem still occurs in the [latest one](https://github.com/drubb/matryo/releases/latest).

## Limits of privacy

The app shows boards only to their owner and the people they are shared with, and admins are no exception. However, an admin can create a reset link and use it to get into an account, and whoever runs the server can read the database, uploads, and backups.

## Accounts and sessions

- Passwords are stored as salted Argon2id hashes (`m=65536, t=3, p=1`) and compared in constant time. Older `scrypt` hashes are upgraded at the next sign-in.
- Session tokens, API tokens, and invite and reset links are stored only as SHA-256 hashes.
- Creating the first account requires a one-time setup code, unless `MATRYO_USERNAME` and `MATRYO_PASSWORD` are set.
- Changing the password ends all other sessions and, by default, revokes the API token. A password reset signs the account out everywhere.
- Sign-in, setup, and password changes are limited to 10 failed attempts in 15 minutes. Sign-ins are counted per IP address and username, with an additional limit of 50 per IP address. The counters are kept in memory.

## API tokens

Each user can have one token (`mtr_…`) for the browser extension. It is shown once and can be revoked in the settings. Tokens cannot create or revoke tokens, and work only for these endpoints:

- `GET /api/boards/tree`
- `GET /api/boards/:id`
- `GET /api/entries/find-link`
- `POST /api/columns/:id/entries`
- `PATCH /api/entries/:id`

All other endpoints need a browser session.

## Access checks

The server checks access on every request. Boards, images, and other items of another account look the same as ones that do not exist (`404`).

## Search engines

Matryo asks search engines not to list any of its pages, including the sign-in page and invite and reset links (`X-Robots-Tag: noindex, nofollow`). This does not hide a public instance from people or scanners that look for it. If it does not need to be public, put it behind a VPN or access control in your reverse proxy. Do not block crawlers with a `robots.txt`, because they would then never see the header.

## Requests to other sites

Matryo downloads titles, preview images, and site icons from the pages you save. This built-in fetcher blocks private and reserved IPv4 and IPv6 addresses, checks every redirect, connects only to the address it has checked, and limits the size of pages and images.

Site icons of bookmarks in a private network are therefore loaded by your browser directly. Bookmarked addresses are never sent to a third-party icon service.
