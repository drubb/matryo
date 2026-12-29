# Contributing

Contributions and bug reports are welcome. Please report security problems [privately](docs/security.md#reporting-a-vulnerability), not as a public issue.

## Development setup

You need Node.js `>= 24.7.0` and pnpm `12.x`.

```bash
pnpm install
pnpm dev
```

Open `http://localhost:5173`. On the first run, Matryo prints a one-time setup code to the terminal, which you enter to create your account. You can also set `MATRYO_USERNAME` and `MATRYO_PASSWORD` before the start.

## Pull requests

1. Fork the repository and create a feature branch.
2. Keep your changes focused and follow the existing conventions. [AGENTS.md](AGENTS.md) describes them in detail, for people as well as coding agents.
3. Run the checks:
   ```bash
   pnpm format:check && pnpm lint && pnpm check && pnpm test && pnpm build
   ```
4. For UI changes, also run `pnpm test:smoke`, `pnpm a11y`, and `pnpm a11y:static`. Check light and dark mode, keyboard navigation, and mobile widths.
5. If the behavior changes for users or admins, update the matching page in `docs/`.
6. Open a pull request that describes what changed and why.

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
| `pnpm format:check`   | Check the formatting without changing files                          |
| `pnpm messages`       | Regenerate `src/lib/paraglide/` from the texts in `messages/`        |
| `pnpm extension:sync` | Copy the shared URL helpers from `src/lib/url.ts` into the extension |
| `pnpm test:smoke`     | Run HTTP and browser smoke tests against the production build        |
| `pnpm reset-password` | Print a password reset link for a username                           |
| `pnpm backup`         | Create a consistent backup of database and uploads in `./backups`    |
| `pnpm a11y:static`    | Run static WCAG 2.2 checks (`pour check src --bp`)                   |
| `pnpm a11y`           | Run the browser accessibility audit (`scripts/a11y-audit.mjs`)       |

## Tech stack

- Frontend: Svelte 5, SvelteKit, Tailwind CSS v4, Lucide icons
- Server and storage: Node.js with `@sveltejs/adapter-node`, the built-in `node:sqlite` in WAL mode, and `crypto.argon2Sync`
- Images: `sharp`
- Content and validation: `zod`, `marked`, `dompurify`, `highlight.js`, `mermaid`
- Tooling: TypeScript, Vite, Vitest, `svelte-check`, `pour`

## Project structure

```text
src/
  hooks.server.ts          # Session cookie and bearer token auth, origin checks
  lib/
    components/            # Svelte UI components (boards, columns, cards, modals, sidebar)
    server/                # SQLite schema and queries, auth, sharing, live updates, link previews
    *.ts                   # Shared types, drag-and-drop helpers, Markdown, appearance
  routes/
    (app)/                 # Workspace layout and board pages for signed-in users
    api/                   # REST endpoints
    login/                 # First-run setup and sign-in page
    public/                # Boards for visitors with a public link
static/                    # Static assets
extension/                 # Chrome extension (Manifest V3)
tests/                     # Vitest unit tests
docs/                      # Documentation for users and admins
```
