# AGENTS.md

Guidelines and project context for coding agents working on **Matryo**.

## Overview

Matryo is a self-hosted, single-user **nested Kanban** web app (`src/`) with a Manifest V3 Chrome companion extension (`extension/`). Boards contain columns; columns contain cards, links, collections, and nested boards.

## Tech Stack & Runtime

- **Package manager:** `pnpm` (`12.x`, `pnpm-lock.yaml` — do not create `package-lock.json`)
- **Runtime:** **Node.js `>= 24.7.0`** (uses built-in `node:sqlite` `DatabaseSync` and `crypto.argon2Sync`)
- **Frontend:** Svelte 5 (runes), SvelteKit 3 (`@sveltejs/adapter-node`), Tailwind CSS v4, `@lucide/svelte`
- **Validation & Content:** `zod`, `marked`, `dompurify`, `highlight.js`, `mermaid`
- **Tests & QA:** Vitest, `svelte-check` (TypeScript 7), `pour` (WCAG 2.2 checks)
- **Import alias:** `#lib/*` → `./src/lib/*`

## Commands

```bash
pnpm dev           # Vite dev server (http://localhost:5173)
pnpm check         # svelte-kit sync && svelte-check
pnpm test          # Vitest unit tests
pnpm build         # Production build into build/
pnpm start         # node build (PORT default 3000; does NOT auto-load .env)
pnpm a11y:static   # Static WCAG 2.2 check (pour check src --bp)
pnpm a11y          # Browser a11y audit (scripts/a11y-audit.mjs)
```

Before finishing code changes, run `pnpm check && pnpm test` (and `pnpm build` for routing, config, CSS, or dependency changes). Check `node --check extension/popup.js` when editing the extension.

## Key Paths

- `src/hooks.server.ts` — Session cookie & `Authorization: Bearer` API auth, origin checks (`chrome-extension://` allowed on mutating API calls), `/login` redirect (`/favicon.svg` and `/api/auth/{status,setup,login}` are public).
- `src/lib/server/db.ts` — SQLite schema/migrations, `withTransaction`, Argon2id password hashing + legacy `scrypt$` verification/rehash.
- `src/lib/server/auth.ts` — Single-user setup, login, sessions, account updates, rate limiting, and SHA-256-hashed `mtr_` API bearer tokens.
- `src/lib/server/settings.ts` — App preferences stored in `app_meta` (`fontSize`, `cardLayout`).
- `src/lib/server/link-preview.ts` — Built-in YouTube/Vimeo oEmbed and Open Graph fetcher with SSRF guards (Iframely support was intentionally removed).
- `src/lib/components/` — Svelte 5 UI components (`BoardView`, `Column`, `EntryCard`, `EntryModal`, `SidebarTree`, `SettingsModal`, `MarkdownEditor`, etc.).
- `src/lib/dnd.ts` — Shared tree-lookup helpers, drag state, and keyboard DnD types/stops.
- `src/routes/api/` — REST endpoints (`auth`, `boards`, `columns`, `entries`, `templates`, `settings`, `links/preview`).
- `extension/` — Chrome Companion Extension (`popup.html`, `popup.js`, `popup.css`, `lib/metadata.js`, `manifest.json`).
- `tests/` — Vitest unit tests (`auth`, `boards`, `links`, `markdown`).

## Conventions & Gotchas

- **Svelte 5 runes:** Use `$props`, `$state`, `$derived`, `$effect`. In modal `$effect`s, guard form/state initialization with a `wasOpen` flag so `invalidateAll()` refreshing props while the modal is open does not wipe one-time UI state (e.g. a newly generated bearer token or success message).
- **Typography & layout preferences:** Use standard Tailwind font-size classes (`text-xs`, `text-sm`, `text-base`, `text-lg`, `text-xl`), not arbitrary `text-[Npx]`/`text-[Nrem]` values. Root font size (`small` 100% / `medium` 110% / `large` 125%) and card density (`minimal` / `standard` / `detailed`) are driven by `html[data-font-size]` and `html[data-card-layout]` in `src/app.css` and bootstrapped in `src/app.html` from `localStorage`.
- **Drag-and-drop & accessibility:**
  - Keep permanently visible `GripVertical` drag handles (`<button type="button">`) on cards, columns, and all sidebar tree rows (recursive `<Self>` calls in `SidebarTree.svelte` must forward keyboard-drag props).
  - Keyboard DnD: `Enter`/`Space` grabs or drops, arrow keys move (bidirectional between board canvas and sidebar), `Escape` cancels and restores focus, `Tab`/outside click/focus cancels without stealing focus.
  - Put `title` tooltips on `<button>`/`<a>`/`<input>` or on a `<span class="inline-flex shrink-0" title="...">` wrapping standalone Lucide SVGs (browsers ignore `title` directly on `<svg>`).
  - Never nest `<button>` inside `<a>` or `<button>`.
  - Keep `Board location` / `Column` / `Position` fields in `EntryModal.svelte` as the non-drag move path.
- **Wording:** Use **"Board"**, never "Sub-Board".
- **Privacy & security:**
  - Never store plaintext passwords, session tokens, or API bearer tokens.
  - Keep `POST` / `DELETE /api/auth/token` restricted to cookie sessions (not bearer tokens).
  - Do not send bookmarked URLs to third-party favicon proxies (`LinkFallbackPreview.svelte` loads `${origin}/favicon.ico` with `referrerpolicy="no-referrer"`).
- **Docker & persistence:** `Dockerfile` uses `node:26-slim`, installs `pnpm@12` via `npm` (Node 26 does not bundle `corepack`), runs as `USER node`, and stores SQLite (`matryo.db` + WAL files) and `uploads/` under `/app/data`. Never commit `data/` or `.env`.
- **Known static a11y baseline:** `pnpm a11y:static` reports pre-existing items on `src/app.html` (`landmark-one-main`, `page-heading-one`) and one false-positive `aria-hidden-focus` warning on a `Search` icon region in `src/routes/(app)/+layout.svelte`. Do not introduce new findings.

## Release Workflow

1. Bump versions together when applicable: `package.json` (`version`) and `extension/manifest.json` (`version` if extension changed). Use SemVer (`MAJOR.MINOR.PATCH`).
2. Verify:
   ```bash
   pnpm check && pnpm test && pnpm build
   ```
3. Commit, tag with leading `v`, and push:
   ```bash
   git add -A
   git commit -m "chore: release X.Y.Z"
   git tag -a vX.Y.Z -m "Matryo vX.Y.Z"
   git push origin main --tags
   ```
4. Publish the GitHub Release (UI or `gh release create vX.Y.Z --title "vX.Y.Z" --generate-notes`).
5. For Coolify deployments, ensure a persistent volume is mounted at `/app/data` and `ORIGIN`, `DATABASE_PATH`, `COOKIE_SECURE=true`, and (behind a proxy) `ADDRESS_HEADER=x-forwarded-for` / `PROTOCOL_HEADER=x-forwarded-proto` are set.
