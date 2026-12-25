# Matryo

A self-hosted, single-user **nested Kanban** workspace. Like Matryoshka dolls, any board can contain cards, links, collections, and more boards — nested as deeply as you need.

![Matryo workspace in dark mode showing nested boards, collections, cards, link previews, favorites, and the sidebar tree](docs/screenshot.png)

## Core Concepts

- **Board** — A horizontal Kanban board made of columns. Boards can live at the root (`Home`) or nested inside any column of another board.
- **Collection** — A columnless grid view for organizing items, links, or nested boards without workflow stages. You can convert between a board and a collection at any time.
- **Card** — A rich note with a title and Markdown body supporting syntax-highlighted code blocks (`highlight.js`), Mermaid diagrams, tables, checklists, and pasted/uploaded images.
- **Link** — A bookmark card with automatic metadata fetching (built-in YouTube/Vimeo oEmbed and Open Graph tags), inline YouTube/Vimeo video playback, duplicate-link detection, optional query-parameter stripping, and direct site favicon fallback when no preview image is available.
- **Template** — Save any board's column structure (names and order) as a reusable template for new boards or collection-to-board conversions.
- **Favorites** — Pin boards, collections, columns, cards, or links for quick access in the sidebar.

## Features

- **Mouse & keyboard drag-and-drop** — Reorder cards, columns, boards, and collections, and move items directly between the board canvas and the sidebar tree. Permanently visible drag handles support keyboard dragging (`Enter`/`Space` to pick up, arrow keys to move, `Enter`/`Space` to drop, `Escape` to cancel, `Tab` cancels cleanly), with live screen-reader announcements. Entry location (board, column, position) can also be edited in the entry modal.
- **Sidebar tree & filter** — Browse the full hierarchy with instant filtering across boards, columns, and favorites.
- **Customizable appearance** — Switch between **System / Light / Dark** themes, **Small (100%) / Medium (110%) / Large (125%)** root font sizes, and **Minimal / Standard / Detailed** card layout densities, persisted server-side and in `localStorage` for flash-free loading.
- **Single-user auth & API tokens** — Passwords hashed with Node's built-in **Argon2id** (`m=65536, t=3, p=1`), account username/password management in Settings, and revocable SHA-256-hashed **Auth Bearer Tokens** (`mtr_…`) for the companion browser extension.
- **Chrome Companion Extension** — Save the active tab straight from your browser DOM or batch-refresh missing link previews using your browser session. See [extension/README.md](extension/README.md).

## Tech Stack

- **Frontend:** [Svelte 5](https://svelte.dev/), [SvelteKit](https://svelte.dev/docs/kit), [Tailwind CSS v4](https://tailwindcss.com/), [Lucide Icons](https://lucide.dev/)
- **Backend & Storage:** Node.js (`>=24.7.0`) via `@sveltejs/adapter-node`, built-in `node:sqlite` (`DatabaseSync`, WAL mode), built-in `crypto.argon2Sync`
- **Content & Validation:** `zod`, `marked`, `dompurify`, `highlight.js`, `mermaid`
- **Tooling & QA:** TypeScript, Vite, Vitest, `svelte-check`, `pour` (WCAG 2.2 checks)

## Requirements

- **Node.js `>= 24.7.0`** *(required for built-in `node:sqlite` and `crypto.argon2Sync`)*
- **pnpm** (`12.x` recommended)

## Getting Started

### Local Development

```bash
pnpm install
pnpm dev
```

Open `http://localhost:5173`. On first run, Matryo prints a one-time setup code to the server logs — enter it on the **Create Account** screen (or pre-seed `MATRYO_USERNAME` and `MATRYO_PASSWORD`).

### Production Build

```bash
pnpm build
node --env-file=.env build   # or export env vars and run: pnpm start
```

> `pnpm start` runs `node build` without a dotenv loader. Pass `--env-file=.env` or inject variables through your shell, systemd, Docker, or hosting platform.

## Environment Variables

Copy [.env.example](.env.example) to `.env` for production configuration:

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `3000` | HTTP port for production (`node build`). Dev server uses Vite's default `5173`. |
| `ORIGIN` | *(required in prod)* | Public origin URL used by `@sveltejs/adapter-node` for CSRF/origin checks (e.g. `http://localhost:3000` or `https://your-domain.example`). Without it, adapter-node assumes HTTPS and rejects plain HTTP sign-in requests. |
| `BODY_SIZE_LIMIT` | `512K` (`50M` in Docker) | Max request body size for `@sveltejs/adapter-node`. Set to `50M` when running `node build` directly so large JSON imports and 10 MB image uploads succeed. |
| `DATABASE_PATH` | `./data/matryo.db` | Path to the SQLite database file (uploads are stored in an `uploads/` sibling directory). |
| `COOKIE_SECURE` | `false` | Set to `true` when serving over HTTPS. |
| `MATRYO_USERNAME` | *(unset)* | Optional: pre-seed the single account username on first startup (recommended for public deployments). |
| `MATRYO_PASSWORD` | *(unset)* | Optional: pre-seed the single account password on first startup (recommended for public deployments). |
| `MATRYO_SETUP_CODE` | *(auto-generated)* | Optional: specify the one-time setup code for `/login` when no user exists. If unset, a random code is printed to the server logs on the first request (such as the Docker health check or opening `/login`). |
| `ADDRESS_HEADER` | *(unset)* | Optional: e.g. `x-forwarded-for` behind a reverse proxy so rate limiting sees real client IPs. |
| `PROTOCOL_HEADER` | *(unset)* | Optional: e.g. `x-forwarded-proto` behind a reverse proxy. |

## Docker / Coolify Deployment

Matryo includes a multi-stage [Dockerfile](Dockerfile) (`node:26-slim`, non-root `USER node`, health check against `/api/auth/status`) and [.dockerignore](.dockerignore).

### Build & Run Locally

```bash
docker build -t matryo .
docker run -d \
  --name matryo \
  -p 3000:3000 \
  -v matryo_data:/app/data \
  -e ORIGIN=http://localhost:3000 \
  -e COOKIE_SECURE=false \
  matryo
```

### Deploy on Coolify

1. Connect your GitHub repository and select **Build Pack: `Dockerfile`**.
2. Set **Ports Exposes** to `3000` and configure your HTTPS domain.
3. Add a **Persistent Storage** volume mounted at **`/app/data`** (stores `matryo.db`, WAL files, and `uploads/`).
4. Set environment variables: `PORT=3000`, `ORIGIN=https://your-domain.example`, `DATABASE_PATH=/app/data/matryo.db`, `COOKIE_SECURE=true`, plus `ADDRESS_HEADER=x-forwarded-for` and `PROTOCOL_HEADER=x-forwarded-proto` if needed behind the proxy.
5. Optional health check: `GET /api/auth/status` (`200 OK` without auth).

> **Backups & Restore:** Because SQLite uses WAL mode, run `pnpm backup [target-dir]` (or `node scripts/backup.mjs /app/data/backups` inside Docker/production images so backups stay inside the persistent volume), which uses `VACUUM INTO` and copies `data/uploads/` consistently while running, or back up the entire `/app/data` volume. To restore, stop Matryo, copy `matryo.db` (remove old `-wal`/`-shm` files) and `uploads/` back into `/app/data`, and restart. You can also export/import workspace data as JSON under **Settings → Data & Backup** (uploaded images are stored separately under `data/uploads`).

## Browser Extension

The Manifest V3 Chrome extension lives in [`extension/`](extension/).

1. Open `chrome://extensions`, enable **Developer mode**, click **Load unpacked**, and select `extension/`.
2. Open the extension popup, click **⚙**, and set your **Matryo Server URL** (default: `http://localhost:5173`).
3. Either stay signed in to Matryo in Chrome, or generate a bearer token in **Matryo → Settings → Browser Extension Token** and paste it into the extension.

## Scripts

| Command | Description |
| --- | --- |
| `pnpm dev` | Start the Vite development server (`http://localhost:5173`) |
| `pnpm build` | Build the production Node server into `build/` |
| `pnpm start` | Start the built server (`node build`) |
| `pnpm preview` | Preview the production build locally |
| `pnpm check` | Run `svelte-kit sync` and `svelte-check` |
| `pnpm test` | Run Vitest unit tests |
| `pnpm test:smoke` | Run HTTP & browser smoke tests against the production build |
| `pnpm backup` | Create a consistent SQLite + `uploads/` backup under `./backups` |
| `pnpm a11y:static` | Run static WCAG 2.2 checks (`pour check src --bp`) |
| `pnpm a11y` | Run browser-based accessibility audit (`scripts/a11y-audit.mjs`) |

## Security Notes

- Passwords are stored as salted **Argon2id** hashes (`$argon2id$v=19$m=65536,t=3,p=1$…`) and verified with `crypto.timingSafeEqual`. Legacy `scrypt` hashes are transparently upgraded on login.
- Session tokens and API bearer tokens are stored only as SHA-256 hashes in SQLite; bearer tokens are displayed once on creation and cannot mint or revoke tokens.
- First-run account creation requires a one-time setup code (logged on startup or set via `MATRYO_SETUP_CODE`) unless pre-seeded via `MATRYO_USERNAME` / `MATRYO_PASSWORD`.
- Changing the password revokes all other active sessions and (by default) the API bearer token.
- Login, setup, and password-change endpoints are rate-limited (10 failed attempts / 15 min per IP, in memory).
- Built-in link preview fetching blocks private/reserved IPv4/IPv6 addresses, validates every redirect hop, pins resolved IPs, and caps downloaded HTML size.

## Project Structure

```text
src/
  hooks.server.ts          # Session cookie & Bearer token auth, origin checks
  lib/
    components/            # Svelte UI components (boards, columns, cards, modals, sidebar)
    server/                # SQLite schema/queries, auth, settings, templates, link previews
    *.ts                   # Shared types, DnD helpers, markdown, theme/font/layout helpers
  routes/
    (app)/                 # Authenticated workspace layout & board routes
    api/                   # REST endpoints (auth, boards, columns, entries, templates, settings, links)
    login/                 # First-run setup & sign-in page
static/                    # Static assets (favicon.svg)
extension/                 # Chrome Companion Extension (Manifest V3)
tests/                     # Vitest unit tests
```

## Contributing

Contributions and bug reports are welcome!

1. Fork the repository and create a feature branch.
2. Make your changes, keeping them focused and following existing conventions.
3. Run checks before opening a pull request:
   ```bash
   pnpm check && pnpm test && pnpm build
   ```
4. For UI changes, also run `pnpm a11y:static` and verify light/dark modes, keyboard navigation, and mobile widths.
5. Open a pull request describing what changed and why.

## License

Released under the [MIT License](LICENSE).
