# Matryo

A self-hosted **nested Kanban** workspace for one person or several, each with their own private boards. Like Matryoshka dolls, any board can contain cards, links, collections, and more boards — nested as deeply as you need.

![A shared Matryo board in dark mode with nested boards, link previews, labels, due dates, assigned people, and comments, next to the sidebar with own and shared boards](docs/screenshot.png)

## Core Concepts

- **Board** — A horizontal Kanban board made of columns. Boards can live at the root (`Home`) or nested inside any column of another board.
- **Collection** — A columnless grid view for organizing items, links, or nested boards without workflow stages. You can convert between a board and a collection at any time.
- **Card** — A rich note with a title and Markdown body supporting syntax-highlighted code blocks (`highlight.js`), Mermaid diagrams, tables, checklists, and pasted/uploaded images.
- **Link** — A bookmark card with automatic metadata fetching (built-in YouTube/Vimeo oEmbed and Open Graph tags), inline YouTube/Vimeo video playback, duplicate-link detection, optional query-parameter stripping, and the site's icon when no preview image is available. Preview images and icons are stored locally.
- **Template** — Save any board's column structure (names and order) as a reusable template for new boards or collection-to-board conversions. Templates are private unless you make them available to everyone.
- **Favorites** — Pin boards, collections, columns, cards, or links for quick access in the sidebar.

## Features

- **Mouse & keyboard drag-and-drop** — Reorder cards, columns, boards, and collections, and move items directly between the board canvas and the sidebar tree. Permanently visible drag handles support keyboard dragging (`Enter`/`Space` to pick up, arrow keys to move, `Enter`/`Space` to drop, `Escape` to cancel, `Tab` cancels cleanly), with live screen-reader announcements. Entry location (board, column, position) can also be edited in the entry modal.
- **Labels, due dates & checklists** — Tag entries with colored labels, set a due date, and tick Markdown tasks directly in the preview. Cards show labels, overdue dates, and task progress, and every board can be filtered by text, label, due date, and assigned person.
- **Archive, trash & undo** — Archive finished entries to clear a board without losing them. Deleted entries, columns, and boards go to a trash that keeps them for 30 days, and each deletion can be undone from the notification.
- **Safe editing** — If an entry was changed elsewhere while you were editing it, Matryo asks before anything is overwritten.
- **Sidebar tree & filter** — Browse the full hierarchy with instant filtering across boards, columns, and favorites.
- **Customizable appearance** — Switch between **System / Light / Dark** themes, **Small (100%) / Medium (110%) / Large (125%)** root font sizes, and **Minimal / Standard / Detailed** card layout densities, persisted server-side and in `localStorage` for flash-free loading.
- **Several accounts** — Admins invite people with one-time links. Everyone gets their own Home, labels, templates, trash, and settings. Any board or collection can be shared with other users, who can either view or edit it.
- **Working together** — On shared boards, changes by other people show up without a reload. Assign cards to people, discuss them in comments, and look up in the activity log who did what.
- **Auth & API tokens** — Passwords hashed with Node's built-in **Argon2id** (`m=65536, t=3, p=1`), account management in Settings, and one revocable SHA-256-hashed **Auth Bearer Token** (`mtr_…`) per user for the companion browser extension. Tokens can only read boards, look up saved links, and create or update entries.
- **Chrome Companion Extension** — Save the active tab straight from your browser DOM or batch-refresh missing link previews using your browser session. See [extension/README.md](extension/README.md).

## Tech Stack

- **Frontend:** [Svelte 5](https://svelte.dev/), [SvelteKit](https://svelte.dev/docs/kit), [Tailwind CSS v4](https://tailwindcss.com/), [Lucide Icons](https://lucide.dev/)
- **Backend & Storage:** Node.js (`>=24.7.0`) via `@sveltejs/adapter-node`, built-in `node:sqlite` (`DatabaseSync`, WAL mode), built-in `crypto.argon2Sync`
- **Content & Validation:** `zod`, `marked`, `dompurify`, `highlight.js`, `mermaid`
- **Tooling & QA:** TypeScript, Vite, Vitest, `svelte-check`, `pour` (WCAG 2.2 checks)

## Requirements

- **Node.js `>= 24.7.0`** _(required for built-in `node:sqlite` and `crypto.argon2Sync`)_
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

| Variable            | Default                   | Description                                                                                                                                                                                                                |
| ------------------- | ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PORT`              | `3000`                    | HTTP port for production (`node build`). Dev server uses Vite's default `5173`.                                                                                                                                            |
| `ORIGIN`            | _(required in prod)_      | Public origin URL used by `@sveltejs/adapter-node` for CSRF/origin checks (e.g. `http://localhost:3000` or `https://your-domain.example`). Without it, adapter-node assumes HTTPS and rejects plain HTTP sign-in requests. |
| `BODY_SIZE_LIMIT`   | `512K` (`256M` in Docker) | Max request body size for `@sveltejs/adapter-node`. Set to `256M` when running `node build` directly so JSON imports (which contain all images) and 10 MB image uploads succeed.                                           |
| `DATABASE_PATH`     | `./data/matryo.db`        | Path to the SQLite database file (uploads and site icons are stored next to it in `uploads/` and `site-icons/`).                                                                                                           |
| `COOKIE_SECURE`     | `false`                   | Set to `true` when serving over HTTPS.                                                                                                                                                                                     |
| `MATRYO_USERNAME`   | _(unset)_                 | Optional: pre-seed the username of the first account, an admin, on first startup (recommended for public deployments).                                                                                                     |
| `MATRYO_PASSWORD`   | _(unset)_                 | Optional: pre-seed the password of the first account on first startup (recommended for public deployments).                                                                                                                |
| `MATRYO_SETUP_CODE` | _(auto-generated)_        | Optional: specify the one-time setup code for `/login` when no user exists. If unset, a random code is printed to the server logs on the first request (such as the Docker health check or opening `/login`).              |
| `ADDRESS_HEADER`    | _(unset)_                 | Optional: e.g. `x-forwarded-for` behind a reverse proxy so rate limiting sees real client IPs.                                                                                                                             |
| `PROTOCOL_HEADER`   | _(unset)_                 | Optional: e.g. `x-forwarded-proto` behind a reverse proxy.                                                                                                                                                                 |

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
3. Add a **Persistent Storage** volume mounted at **`/app/data`** (stores `matryo.db`, WAL files, `uploads/`, and `site-icons/`).
4. Set environment variables: `PORT=3000`, `ORIGIN=https://your-domain.example`, `DATABASE_PATH=/app/data/matryo.db`, `COOKIE_SECURE=true`, plus `ADDRESS_HEADER=x-forwarded-for` and `PROTOCOL_HEADER=x-forwarded-proto` if needed behind the proxy.
5. Optional health check: `GET /api/auth/status` (`200 OK` without auth).

> **Backups & Restore:** Because SQLite uses WAL mode, run `pnpm backup [target-dir]` (or `node scripts/backup.mjs /app/data/backups` inside Docker/production images so backups stay inside the persistent volume), which uses `VACUUM INTO` and copies `data/uploads/` consistently while running, or back up the entire `/app/data` volume. To restore, stop Matryo, copy `matryo.db` (remove old `-wal`/`-shm` files) and `uploads/` back into `/app/data`, and restart. You can also export/import workspace data as JSON, including images, under **Settings → Data & Backup**.
>
> Matryo also saves copies on its own: before a schema migration (`matryo.db.bak-v…` next to the database) and before a JSON import (`backups/pre-import-….db`, the newest five are kept).

## Accounts

The first account is an admin. Under **Users** in the sidebar, admins can invite people, change roles, create password reset links, and disable or delete accounts. At least one active admin always remains.

Matryo does not send email. Invite and reset links are shown once, and you pass them on yourself. Each link works a single time. Invites expire after 7 days and reset links after 24 hours. A new reset link replaces the earlier one.

If no admin can sign in anymore, create a reset link on the server:

```bash
node scripts/reset-password.mjs <username>                      # or: pnpm reset-password <username>
docker exec matryo node scripts/reset-password.mjs <username>   # in Docker
```

### Sharing boards

Open a board and click **Share** to give other users access to it and everything inside it. Home itself cannot be shared.

| Access   | Allows                                                                                                                              |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Can view | Open boards, cards, links, and the archive, and mark favorites                                                                      |
| Can edit | Also create, change, move, and delete everything inside the board, but not move, archive, or delete the shared board itself         |
| Owner    | Also share the board, take away access, and move items out of it. Boards belong to the user whose Home they are in, never to admins |

- Shared boards appear under **Shared with me** in the sidebar and in the browser extension. You can leave them at any time.
- Access given on a nested board adds to the access from the boards around it. It can be raised there, but not reduced.
- Everyone with access can see who else has it. To share boards, all signed-in users can see the names of the active accounts.
- Deleted items go to the trash of the owner. Whoever deleted them can undo that right away, and restored boards are shared again as before.
- Labels belong to the owner. Editors can assign the ones that are already used on the boards they can see.
- Moving something to a board of another user makes that user the owner. Matryo asks before it does that.

### Templates for everyone

Templates are private. To offer one to all users, tick **Make available to everyone** when you save it, or **Available to everyone** later under **Templates**. Others can then use it for their boards and see who it is from. Only you can take it back, and only you or an admin can delete it. Boards that were made from it stay as they are.

The option appears as soon as there is a second account. Imported templates are private, so an import of your own export takes back what you offered before.

### Working together

Shared boards offer a few things that private boards leave out:

- Changes by others appear on their own. While you drag something or have a dialog open, they wait until you are done.
- Everyone with access to a board can be assigned to the cards, links, and boards in it. An assignment ends when the person loses access.
- Editors and the owner can comment on cards and links, and viewers can read along. Authors can change and delete their comments, and the owner of the board can delete all of them.
- **Activity** lists who added, changed, moved, archived, deleted, or commented on something, for 90 days. It starts when a board is shared, and new members only see what happened since they joined.

Matryo sends no notifications.

Live updates use a connection that stays open (server-sent events at `/api/events`). Reverse proxies usually pass it on without changes. If updates arrive late or only after a reload, turn off response buffering for that path. nginx follows the `X-Accel-Buffering: no` header that Matryo sends. Behind a proxy without HTTP/2, browsers only allow six connections per site, which limits how many Matryo windows can be visible at the same time.

### Privacy and backups

**Limits of privacy:** the app shows boards only to their owner and the people they are shared with, and admins are no exception. However, an admin can create a reset link and use it to get into an account, and whoever runs the server can read the database, uploads, and backups.

An export or import covers only your own boards, including comments with the names of their authors. Imported comments of other people keep the name but are not linked to an account. An import replaces them, so other people lose access to boards you shared. `pnpm backup` and the automatic copies contain the data of all accounts.

### Upgrading to 2.0.0 (schema version 7)

- The database is migrated on the first start, after a backup copy has been saved next to it (`matryo.db.bak-v…`). Older Matryo versions cannot open the migrated database.
- Everything stays with your account, which becomes an admin. Sign-ins, API token, and links to boards keep working. Nothing is shared until you share it.
- Imports no longer overwrite IDs that other accounts use, and replace IDs that Matryo did not create itself.
- Update the browser extension as well, so that it shows boards other people share with you.

To go back to 1.x, stop Matryo and restore the backup. Everything that was added or changed since the upgrade is lost.

1. Move `matryo.db`, `matryo.db-wal`, and `matryo.db-shm` out of the data folder.
2. Copy the `matryo.db.bak-v…` file from the time of the upgrade to `matryo.db`.
3. Start the older version.

### Upgrading to schema version 3

- The database is migrated on the first start, after a backup copy has been saved. Older Matryo versions cannot open the migrated database, so keep the backup if you might go back.
- API tokens are now limited to what the browser extension needs. Scripts that used a token for other endpoints, such as `/api/export`, get `403` and need a session cookie.
- Preview images of links are now stored in `uploads/`, so opening a board no longer contacts other sites for them. After each start, Matryo downloads missing images in the background, which causes outgoing requests to the sites you have bookmarked. If a download fails, the original address is kept.

## Browser Extension

The Manifest V3 Chrome extension lives in [`extension/`](extension/). Each release also contains it as `matryo-extension-vX.Y.Z.zip`, with the same version number as Matryo.

1. Download the zip from the [latest release](https://github.com/drubb/matryo/releases/latest) and unzip it, or use `extension/` from your copy of the repository.
2. Open `chrome://extensions`, enable **Developer mode**, click **Load unpacked**, and select that folder.
3. Open the extension popup, click **⚙**, and set your **Matryo Server URL** (default: `http://localhost:5173`).
4. Either stay signed in to Matryo in Chrome, or generate a bearer token in **Matryo → Settings → Browser Extension Token** and paste it into the extension.

To update it later, see [extension/README.md](extension/README.md#update).

## Scripts

| Command               | Description                                                          |
| --------------------- | -------------------------------------------------------------------- |
| `pnpm dev`            | Start the Vite development server (`http://localhost:5173`)          |
| `pnpm build`          | Build the production Node server into `build/`                       |
| `pnpm start`          | Start the built server (`node build`)                                |
| `pnpm preview`        | Preview the production build locally                                 |
| `pnpm check`          | Run `svelte-kit sync` and `svelte-check`                             |
| `pnpm test`           | Run Vitest unit tests                                                |
| `pnpm lint`           | Lint scripts and extension (ESLint), `src/` and `tests/` (oxlint)    |
| `pnpm format`         | Format all files with Prettier                                       |
| `pnpm extension:sync` | Copy the shared URL helpers from `src/lib/url.ts` into the extension |
| `pnpm test:smoke`     | Run HTTP & browser smoke tests against the production build          |
| `pnpm reset-password` | Print a password reset link for a username                           |
| `pnpm backup`         | Create a consistent SQLite + `uploads/` backup under `./backups`     |
| `pnpm a11y:static`    | Run static WCAG 2.2 checks (`pour check src --bp`)                   |
| `pnpm a11y`           | Run browser-based accessibility audit (`scripts/a11y-audit.mjs`)     |

## Security Notes

- Passwords are stored as salted **Argon2id** hashes (`$argon2id$v=19$m=65536,t=3,p=1$…`) and verified with `crypto.timingSafeEqual`. Legacy `scrypt` hashes are transparently upgraded on login.
- Session tokens and API bearer tokens are stored only as SHA-256 hashes in SQLite; bearer tokens are displayed once on creation and cannot mint or revoke tokens.
- API tokens work only for `GET /api/boards/tree`, `GET /api/boards/:id`, `GET /api/entries/find-link`, `POST /api/columns/:id/entries`, and `PATCH /api/entries/:id`. All other endpoints need a browser session.
- Each request checks access on the server. Boards, images, and other items of another account look the same as ones that do not exist (`404`).
- Invite and reset links are stored only as SHA-256 hashes, and a password reset signs the account out everywhere.
- First-run account creation requires a one-time setup code (logged on startup or set via `MATRYO_SETUP_CODE`) unless pre-seeded via `MATRYO_USERNAME` / `MATRYO_PASSWORD`.
- Changing the password revokes all other active sessions and (by default) the API bearer token.
- Login, setup, and password-change endpoints are rate-limited in memory (10 failed attempts per 15 min; for logins per IP and username, plus 50 per IP).
- Built-in link preview fetching blocks private/reserved IPv4/IPv6 addresses, validates every redirect hop, pins resolved IPs, and caps the size of downloaded pages and images. Site icons of bookmarks in a private network are therefore loaded by your browser directly.

## Project Structure

```text
src/
  hooks.server.ts          # Session cookie & Bearer token auth, origin checks
  lib/
    components/            # Svelte UI components (boards, columns, cards, modals, sidebar)
    server/                # SQLite schema/queries, auth, settings, templates, labels, trash, link previews
    *.ts                   # Shared types, DnD helpers, markdown, theme/font/layout helpers
  routes/
    (app)/                 # Authenticated workspace layout & board routes
    api/                   # REST endpoints (auth, boards, columns, entries, templates, labels, trash, settings, links)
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
   pnpm format:check && pnpm lint && pnpm check && pnpm test && pnpm build
   ```
4. For UI changes, also run `pnpm test:smoke`, `pnpm a11y`, and `pnpm a11y:static` and verify light/dark modes, keyboard navigation, and mobile widths.
5. Open a pull request describing what changed and why.

## License

Released under the [MIT License](LICENSE).
