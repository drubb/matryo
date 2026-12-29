# Installation

Matryo runs as a single container or Node.js process and keeps all its data in one folder. The [quick start](../README.md#quick-start) covers a local test. This page describes permanent installations.

## Docker

Each release is published as `ghcr.io/drubb/matryo` for `amd64` and `arm64`, with these tags:

| Tag      | Content                                     |
| -------- | ------------------------------------------- |
| `latest` | The newest release, without prereleases     |
| `2`      | The newest release of a major version       |
| `2.1`    | The newest patch release of a minor version |
| `2.1.1`  | Exactly this release                        |

For a server with a domain, run Matryo behind a reverse proxy that handles HTTPS:

```bash
docker run -d \
  --name matryo \
  --restart unless-stopped \
  -p 127.0.0.1:3000:3000 \
  -v matryo_data:/app/data \
  -e ORIGIN=https://your-domain.example \
  -e COOKIE_SECURE=true \
  -e ADDRESS_HEADER=x-forwarded-for \
  -e PROTOCOL_HEADER=x-forwarded-proto \
  ghcr.io/drubb/matryo:latest
```

The volume at `/app/data` holds the database, `uploads/`, `site-icons/`, and `thumbnails/`. Without it, your data is lost when the container is replaced.

The container runs as the user `node` (UID 1000). If you mount a folder of the host instead of a volume, that user needs write access to it. The built-in health check requests `/api/auth/status`, which works without signing in.

### Build the image yourself

```bash
docker build -t matryo .
```

Then use `matryo` instead of `ghcr.io/drubb/matryo:latest` in the commands above.

## Coolify

1. Connect the GitHub repository and select **Build Pack: `Dockerfile`**.
2. Set **Ports Exposes** to `3000` and configure your HTTPS domain.
3. Add a **Persistent Storage** volume mounted at `/app/data`.
4. Set the environment variables `PORT=3000`, `ORIGIN=https://your-domain.example`, `DATABASE_PATH=/app/data/matryo.db`, and `COOKIE_SECURE=true`. Behind the proxy, also set `ADDRESS_HEADER=x-forwarded-for` and `PROTOCOL_HEADER=x-forwarded-proto`.
5. Optionally add a health check for `GET /api/auth/status`, which answers `200 OK`.

## Node.js without Docker

You need Node.js `>= 24.7.0`, because Matryo uses its built-in `node:sqlite` and `crypto.argon2Sync`, and pnpm `12.x`.

```bash
pnpm install
pnpm build
cp .env.example .env         # then adjust the values
node --env-file=.env build
```

`pnpm start` also starts the server, but does not read `.env`. Use it when your shell, systemd, or hosting platform sets the variables.

### Images

The server converts images to WebP and creates small versions for cards with [sharp](https://sharp.pixelplumbing.com). It needs a 64-bit ARM processor, or an x86-64 one that supports x86-64-v2, like almost all from the last ten years. Where it does not work, Matryo writes a message to the log and stores and shows the original images.

## First account

While there is no account, Matryo writes a one-time setup code to the server log and asks for it at `/login`. The code appears on the first request, such as the health check or opening the page.

For public deployments, set `MATRYO_USERNAME` and `MATRYO_PASSWORD` before the first start instead. The account then exists from the beginning.

## Environment variables

[.env.example](../.env.example) contains a starting point for production.

| Variable                   | Default                         | Description                                                                                                                                                                         |
| -------------------------- | ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PORT`                     | `3000`                          | HTTP port of the production server. The development server uses `5173`.                                                                                                             |
| `ORIGIN`                   | _(required)_                    | Public address, such as `https://your-domain.example`. It is used to check where requests come from. Without it, the server assumes HTTPS and rejects sign-ins over plain HTTP.     |
| `BODY_SIZE_LIMIT`          | `512K` (`256M` in Docker)       | Largest accepted request. Set it to `256M` without Docker, so that attached files, images (up to 10 MB), and imports (which contain all of them) work.                              |
| `DATABASE_PATH`            | `./data/matryo.db`              | Path of the SQLite database. `uploads/`, `site-icons/`, and `thumbnails/` are stored next to it. The Docker image uses `/app/data/matryo.db`.                                       |
| `COOKIE_SECURE`            | `false`                         | Set it to `true` when Matryo is served over HTTPS.                                                                                                                                  |
| `MATRYO_USERNAME`          | _(unset)_                       | Username of the first account, an admin, created on the first start.                                                                                                                |
| `MATRYO_PASSWORD`          | _(unset)_                       | Password of the first account.                                                                                                                                                      |
| `MATRYO_SETUP_CODE`        | _(generated)_                   | Your own one-time setup code. If it is unset, a random code is written to the server log.                                                                                           |
| `MATRYO_MAX_ATTACHMENT_MB` | `25`                            | Largest file that people can attach to an entry, in MB. `0` turns attaching files off. It cannot be larger than `BODY_SIZE_LIMIT`, and a reverse proxy can have a limit of its own. |
| `BACKUP_INTERVAL_HOURS`    | _(unset)_                       | Hours between [scheduled backups](administration.md#scheduled-backups), such as `24`. Without it, there are none.                                                                   |
| `BACKUP_KEEP`              | `7`                             | How many scheduled backups to keep.                                                                                                                                                 |
| `BACKUP_DIR`               | `backups/` next to the database | Folder for scheduled backups.                                                                                                                                                       |
| `ADDRESS_HEADER`           | _(unset)_                       | Header with the client's IP address behind a reverse proxy, such as `x-forwarded-for`. Rate limiting and the limits for visitors with a public link need it to tell clients apart.  |
| `PROTOCOL_HEADER`          | _(unset)_                       | Header with the original protocol behind a reverse proxy, such as `x-forwarded-proto`.                                                                                              |

Set the two header variables only if a proxy in front of Matryo sets these headers. Otherwise, clients could send any value themselves.

## Reverse proxies and live updates

Live updates use a connection that stays open (server-sent events at `/api/events`, and at `/api/public/<token>/events` for visitors with a [public link](sharing.md#public-links)). Reverse proxies usually pass it on without changes. If updates arrive late or only after a reload, turn off response buffering for these paths. nginx follows the `X-Accel-Buffering: no` header that Matryo sends.

Matryo compresses pages and data itself (Brotli or gzip), so the proxy does not have to. If it does so anyway, leave out `text/event-stream`, or live updates arrive late.

Use HTTP/2 between browser and proxy if you can. Without it, browsers only allow six connections per site, which limits how many Matryo windows can be visible at the same time.

## Size limits of reverse proxies

A reverse proxy can have a limit of its own for requests, such as `client_max_body_size` in nginx with a default of 1 MB. Set it to the value of `BODY_SIZE_LIMIT`, so that attached files and imports work. An export with many files can be larger than that. Raise both limits to import it.

## Public links behind a proxy with its own sign-in

[Public links](sharing.md#public-links) are for people without an account. If your proxy asks for its own sign-in, visitors only get past it if you make exceptions for `/public/`, `/api/public/`, `/_app/` (the program files), and `/favicon.svg`. Matryo still checks the link with every request. Keep the sign-in for all other paths.

## Installing it as an app and push messages

Browsers only offer to [install Matryo](apps-and-import.md#installing-the-app) if it is served over HTTPS. If your proxy asks for its own sign-in, it has to let requests with its cookie reach `/manifest.webmanifest` and `/service-worker.js`.

[Push messages](due-dates-and-inbox.md#push-messages) need HTTPS as well, a correct `ORIGIN`, and outgoing HTTPS connections from the server to the push services of the browsers. See [what these services learn](security.md#push-messages).

## Next steps

Set up [backups](administration.md#backups) and [invite other people](administration.md#accounts).
