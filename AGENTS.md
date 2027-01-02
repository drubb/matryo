# AGENTS.md

Guidelines and project context for coding agents working on **Matryo**.

## Overview

Matryo is a self-hosted **nested Kanban** web app with private accounts (`src/`) with a Manifest V3 Chrome companion extension (`extension/`). Boards contain columns; columns contain cards, links, collections, and nested boards.

## Tech Stack & Runtime

- **Package manager:** `pnpm` (`12.x`, `pnpm-lock.yaml` — do not create `package-lock.json`)
- **Runtime:** **Node.js `>= 24.7.0`** (uses built-in `node:sqlite` `DatabaseSync` and `crypto.argon2Sync`)
- **Frontend:** Svelte 5 (runes), SvelteKit 3 (`@sveltejs/adapter-node`), Tailwind CSS v4, `@lucide/svelte`
- **Texts:** Paraglide JS (`@inlang/paraglide-js`), in English and German
- **Images:** `sharp`
- **Validation & Content:** `zod`, `marked`, `dompurify`, `highlight.js`, `mermaid`
- **Tests & QA:** Vitest, `svelte-check` (TypeScript 7), `pour` (WCAG 2.2 checks)
- **Import alias:** `#lib/*` → `./src/lib/*`

## Commands

```bash
pnpm dev           # Vite dev server (http://localhost:5173)
pnpm check         # Messages, svelte-kit sync && svelte-check, plus tsc for the service worker
pnpm messages      # Regenerate src/lib/paraglide/ from messages/*.json (dev, test, and build do it too)
pnpm test          # Vitest unit tests
pnpm lint          # ESLint (scripts, extension) + oxlint (src, tests)
pnpm format        # Prettier for all files (CI runs format:check)
pnpm extension:sync # Regenerate extension/lib/url.js from src/lib/url.ts
pnpm test:smoke    # HTTP + browser smoke tests (needs a build)
pnpm build         # Production build into build/
pnpm start         # node build (PORT default 3000; does NOT auto-load .env)
pnpm a11y:static   # Static WCAG 2.2 check (pour check src --bp)
pnpm a11y          # Browser a11y audit (scripts/a11y-audit.mjs)
```

Before finishing code changes, run `pnpm format && pnpm lint && pnpm check && pnpm test` (and `pnpm build` for routing, config, CSS, or dependency changes). Check `node --check extension/popup.js` when editing the extension. For UI changes also run `pnpm test:smoke` and `pnpm a11y` after a build.

## Key Paths

- `src/hooks.server.ts` — Session cookie & `Authorization: Bearer` API auth (tokens only reach the endpoints that `src/lib/server/api-scopes.ts` lists for their scope), origin checks (`chrome-extension://` allowed on mutating API calls), `/login` redirect (`/favicon.svg`, `/invite/*`, `/reset/*`, `/api/auth/{status,setup,login,invite,reset}`, `/api/calendar/*`, `/public/*`, and `/api/public/*` are public).
- `messages/en.json`, `de.json` — All texts of the app and the server, one entry for each message. `project.inlang/settings.json` lists the languages. `src/lib/paraglide/` is generated from both, stays out of Git, and must not be edited.
- `src/lib/server/locale.ts` — Decides about the language of an answer: the setting of the user, or else the browser. Requests with an API token are answered in English. `withLocale` sets the language for code without a request, such as push messages, which use the language of the receiver (`localeOf`). The browser takes the language and its region from `<html lang>` (`hooks.client.ts`).
- `src/lib/server/db.ts` — SQLite schema/migrations (`user_version` 23), backups before migrations and imports, `withTransaction`. `migrate-v4.ts` turns single-user databases into multi-user ones, `password.ts` has Argon2id hashing + legacy `scrypt$` verification.
- `src/lib/server/compression.ts` — Compresses pages and JSON in `hooks.server.ts`. Only answers with a `Content-Length` are compressed, which leaves out live updates and exports.
- `src/lib/server/access.ts` — All access rules: `requireEntry`, `requireColumn`, `requireManage` (moving, archiving, and deleting change the board around an entry), `VISIBLE_BOARDS` for lists, and the `root` alias. `upload-access.ts` does the same for images.
- `src/lib/server/members.ts` — Sharing boards, the list of people, and what happens when an entry moves to another owner.
- `src/lib/server/public-links.ts`, `public-boards.ts` — Public links of boards, which show them to people without an account. The first manages them for the owner, the second reads what visitors get (`/public/[token]`, `/api/public/[token]/…`). It lists every column and field on its own, so new data about entries stays private until it is added there on purpose. Every read starts with `requirePublicEntry` or `requirePublicLink` from `access.ts`. `file-responses.ts` sends files for both signed-in users and visitors. Home can never have a public link. The page is `src/routes/public/`.
- `src/lib/server/visitor-votes.ts` — Votes of visitors with a public link, if its owner allows them (`votes_on` of the link, on top of the rules of the board). A cookie tells visitors apart, and people with access vote with their account. `adoptVisitorVotes` moves their earlier votes from the cookie to it, before every page. `rate-limit.ts` limits what one IP address can do. Both kinds of votes go through `changeVotes` in `votes.ts`. Every total has to count `entry_votes` and `visitor_votes`.
- `src/lib/server/events.ts` — Live updates (`/api/events`). `notifyEntry` announces a change to everyone who can see it, and `live.ts` in the browser reloads what is affected. Public pages have their own stream (`openPublicEventStream`, `public-board.svelte.ts`), which `notifyEntry` and `notifyOwnBoards` serve too. It must never say what has changed. `event-stream.ts` keeps both connections open.
- `src/lib/server/assignees.ts`, `votes.ts`, `comments.ts`, `activity.ts` — Who takes care of an entry, votes (viewers can vote) and their rules for each board, comments on cards and links, and the log of shared boards (90 days).
- `src/lib/server/inbox.ts` — What concerns a user (`addInboxItem`). Items only point to an entry, so they need no change when its title does, and every query checks access. Unread reminders of entries that are done stay in the table and are hidden (`IS_WAITING`), so they come back when the entry is opened again. The page is `/inbox`, `inbox-text.ts` has the words, and `notifyInbox` updates the counter.
- `src/lib/server/push.ts`, `web-push.ts` — Push messages for new items (`queuePush`), and their encryption without a library. Devices belong to a session and end with it. Tests replace `transport`, since they must never contact a push service. The service worker shows the messages, and `src/lib/push.ts` turns them on in the browser.
- `src/lib/server/reminders.ts` — Reminders for due dates, sent by a job that runs without requests. It stores the last day for each user (`reminded_until`). Days of users need their `timeZone` from the settings. Never use the time zone of the server.
- `src/lib/server/bulk.ts` — One action for several entries (`/api/entries/bulk`), all or nothing. It uses `applyEntryUpdate` and `applyEntryDeletion` from `boards.ts`, which run inside a transaction of the caller. `board-selection.svelte.ts` holds the selection in the browser.
- `src/lib/import-files.ts` — Reads Trello boards and bookmark files in the browser, whose time zone decides about due dates, and turns them into one format. `src/lib/server/import-content.ts` (`/api/import/content`) checks that format and adds it as a new board. It never changes what exists.
- `src/lib/server/trello.ts` — Direct import from Trello with a token of the user (`/api/import/trello/…`). It contacts only `api.trello.com`, with checked IDs and without redirects. Never store or log the token, put it into an address, or answer with `401`, which signs the user out. An admin adds the API key in the settings (`app_meta`). Never ship one, since all installations would depend on it. `trello-board.ts` in the browser reads the pages and hands them to `import-files.ts`, and `trello-files.svelte.ts` fetches the files one by one. A file starts as a link in the text of its entry. `storeTrelloFile` attaches it and removes the link in one transaction, so requests can be repeated. Tests replace `transport`, since they must never contact Trello.
- `src/lib/server/attachments.ts` — Files on cards and links, stored without their name in `uploads/files/`, so backups cover them. Several rows can share a file. `/api/attachments/[id]` sends them only as downloads and must never serve them with their own type. Uploads are the raw request body with the name in `X-File-Name`, written to the disk piece by piece.
- `src/lib/server/content.ts` — Reads entries with everything inside them and adds them again, for duplicates and for templates with entries (`template_contents`). Files and images of a template have to stay on the disk, so the cleanup jobs look at its content too.
- `src/lib/server/zip.ts`, `export.ts` — Exports as ZIP files, written and read without a library. `?format=zip` is what the settings offer. JSON has no attached files, but imports of it have to keep working.
- `src/lib/server/versions.ts` — Texts of entries from before a change (`keepVersion`, 50 per entry). `actor.tokenName` tells changes with an API token apart. `text-diff.ts` compares versions in the browser.
- `src/lib/server/users.ts`, `links.ts`, `workspace.ts` — User management, one-time invite and reset links, and creating an account with its Home.
- `src/lib/server/auth.ts` — First-run setup, login, sessions, account updates, rate limiting, and SHA-256-hashed `mtr_` API tokens, several per user.
- `src/lib/server/schemas.ts` — Zod schemas that check requests and imports. `src/lib/types.ts` has the types that server and client share.
- `src/lib/server/boards.ts` — Boards, entries, archive. `columns.ts`, `favorites.ts`, `search.ts`, `labels.ts`, and `trash.ts` (30 days) sit next to it.
- `src/lib/server/board-path.ts` — Where an entry is (`locationOf`, `getBreadcrumbs`, `isArchived`). It must not import `boards.ts`, since `inbox.ts` and others that `boards.ts` needs use it too.
- `src/lib/server/link-lookup.ts` — Finds links that are saved already (`normalizeUrlForLookup`), for the hint about duplicates and for imports.
- `src/lib/server/preview-images.ts` — Copies remote preview images into `uploads/`, in the background when a link is saved, after an import, and once per server start.
- `src/lib/server/images.ts`, `image-uploads.ts` — Conversion of images in texts and of preview images to WebP without metadata (`convertImage`), before they are stored. Never store an image without it. A daily job converts files that are missing in `converted_uploads`: old ones and those from imports. They keep their names, so the extension can be wrong and `sendUpload` looks at the content. `images.ts` is the only place that loads `sharp`, and it blocks all decoders but those for uploads.
- `src/lib/server/thumbnails.ts` — Small WebP versions of uploads for cards (`?thumbnail`, `thumbnailUrl` in the browser), made with `sharp` on the first request and stored in `thumbnails/` next to `uploads/`. A cache only: not part of exports or backups. Whenever there is no thumbnail, the original is sent. An empty file means that the original is the better choice.
- `src/lib/server/site-icons.ts` — Site icons for links without a preview image, stored in `site-icons/` next to `uploads/`. A cache only: not part of exports or backups. SVG is allowed only here (never in `uploads/`), only in `<img>`, and only with the `sandbox` policy that `/api/site-icon` sends.
- `src/lib/server/backups.ts` — List of the backups on the server (`findBackups`), and creating and deleting them (`/api/admin/backups`, `settings/backups/`), for the first admin only. Requests name a backup, and the name is looked up in the list, never used as a path. Never add a download, since backups contain the boards of everyone. Long tasks go through `startTask`, and the page asks for their state. New kinds of backups have to be added to `BACKUP_RE`. A `.partial` folder that has changed in the last 10 minutes counts as still being saved, possibly by another process, and cannot be deleted.
- `src/lib/server/restore.ts` — Replaces all data with that of a backup while the server is running. It updates a copy of the backup first, and then copies all tables in one transaction on the open connection. There must be no `await` between completing the safety backup and `replaceData`. Sessions, devices, and account links are never restored. The first admin keeps the mark, the current password, and the session, so the backup must have the same account (`id` and `created_at`). Never trust `is_first_admin` of a backup, since updating an old one only guesses it. `data-files.ts` lists and removes the files next to the database, for this and for a reset.
- `src/lib/server/reset.ts` — Empties the server (`/api/admin/reset`, `settings/reset/`), for the first admin only, whose account stays. It empties every table that is not in `ACCOUNT_TABLES`. New folders for files have to be added to `data-files.ts`. The database connection stays, since jobs hold on to it. There must be no `await` between completing the backup (`finishBackup`) and `clearDatabase`, or changes in between are lost.
- `scripts/create-backup.mjs` — Creates a backup, for `scripts/backup.mjs` and for the scheduled ones in `src/lib/server/scheduled-backups.ts`. `prepareBackup` is for a reset or a restore and copies the database last. `createBackup` fails if one of them happened in the meantime (`LAST_RESET_KEY`). The names of the backup folders are the only record of when one was made. `jobs.ts` runs recurring tasks (`startJob`) and pauses them during a reset or a restore (`withoutJobs`, only one at a time), so long ones have to check `shouldJobsStop`.
- `src/lib/server/my-work.ts` — Entries with a due date or assigned to the user from all boards (`listWork`). `src/lib/my-work.ts` groups them in the browser, whose time zone decides what is due today.
- `src/lib/server/mcp.ts`, `mcp-tools.ts` — MCP server at `/api/mcp`, for the current protocol version and for older ones that start with `initialize`. Tools call the same functions as the API, so they add no access rules. Never add tools that delete, share, manage public links, or set `transferOwnership`, and keep `revision` out of results with shortened text. Results mark public boards with `public: true`.
- `src/lib/done.ts` — When a move changes whether an entry is done (`isDoneAfterMove`), for server and browser, and the filter for it. The database has `done_at` of entries and `marks_done` of columns, and the API only says `isDone` and `marksDone`. `listWork` leaves out what is done, unless it is asked for (`includeDone`, for the calendar). Copies, and boards from templates, start as not done. Never guess from the name of a column what it is used for.
- `src/lib/server/calendar.ts` — Feed of due dates (iCalendar) at `/api/calendar/<token>.ics`. Only tokens with the scope `calendar` work there, and they work nowhere else.
- `src/lib/server/settings.ts` — Preferences per user, stored in `user_settings` (`fontSize`, `cardLayout`, `singleKeyShortcuts`).
- `src/lib/server/link-preview.ts` — Built-in YouTube/Vimeo oEmbed and Open Graph fetcher with SSRF guards (Iframely support was intentionally removed).
- `src/lib/components/` — Svelte 5 UI components (`BoardView`, `Column`, `EntryCard`, `EntryModal`, `SidebarTree`, `MarkdownEditor`, etc.). `LazyModal.svelte` loads the code of a dialog when it opens for the first time. Dialogs of `BoardView` and the public page go through it, so that boards start without the Markdown code. `Dropdown.svelte` is for menus and small panels, which open above everything else (popover).
- `src/routes/(app)/settings/` — Settings, one page for each section. `users/` is for admins only, and `backups/` and `reset/` for the first one. Never name a route folder `data`, since `.gitignore` leaves it out. `src/lib/settings-api.ts` saves preferences.
- `src/lib/board-state.svelte.ts` — Board data on screen with optimistic changes. `board-dnd`, `board-keyboard-dnd`, `sidebar-dnd`, `board-filter`, and `board-sort` (all `.svelte.ts`) hold the interaction logic, so `BoardView.svelte` and `(app)/+layout.svelte` only compose them. `Column` and `EntryCard` take the whole `BoardDragDrop` as `drag`, and nothing can be dragged without it, as on public pages.
- `src/lib/touch-drag.ts` — Sends drag events for a finger on a drag handle (`{@attach touchDrag}`), so drop targets need no code for touch. Every new drag handle needs it.
- `src/routes/(app)/share/` — Form for what other apps share (`share_target` in the manifest, `shared-content.ts`). The service worker moves the data behind the `#`, so it stays out of the page request. Opening the page only looks for duplicates of the address (`find-link`). It must never save anything or contact the website on its own, since any website can link to it. `next-path.ts` decides which pages may follow after signing in.
- `src/service-worker/` — Caches only hashed build files and `static/offline.html`. Never cache pages, API responses, or uploads. It has its own `tsconfig.json`, which `pnpm check` covers. It is registered only in builds, not by `pnpm dev`.
- `src/lib/entry-api.svelte.ts` — `patchEntry`, for every change of an entry from the client. It asks before a move to another owner, which the server refuses with `428` until `transferOwnership` is set.
- `src/lib/shortcuts.ts` — Keyboard shortcuts of the app (`readShortcut`). The app layout handles the ones that work everywhere and `BoardView` those for boards. New ones also belong into `ShortcutsModal.svelte` and the user guide.
- `src/lib/toast.svelte.ts` — The one notification store (`toasts.show`, `toasts.showError`), rendered once in the layout.
- `src/lib/markdown-summary.ts` — Card snippets and task parsing without `marked`, shared by server and client.
- `src/lib/dnd.ts` — Shared tree-lookup helpers, drag state, and keyboard DnD types/stops.
- `src/routes/api/` — REST endpoints (`auth`, `boards`, `calendar`, `columns`, `entries`, `templates`, `labels`, `trash`, `export`, `import`, `attachments`, `inbox`, `push`, `mcp`, `public`, `search`, `settings`, `events`, `users` (names to share with), `links/preview`, `site-icon`, and `admin` for account management).
- `extension/` — Chrome Companion Extension (`popup.html`, `popup.js`, `popup.css`, `lib/metadata.js`, `manifest.json`). `lib/url.js` is generated, do not edit it.
- `docs/` — Documentation for users (`user-guide`, `sharing`, `due-dates-and-inbox`, `apps-and-import`) and admins (`installation`, `administration`, `security`). Notes about upgrading to a version belong only into its GitHub release. `README.md` only has the pitch, the quick start, and links. The name of its screenshot ends with the version it shows (`screenshot-X.Y.Z.png`), so that browsers never show an old one. Rename it only together with a new picture. The social preview is uploaded separately in the settings of the GitHub repository. `CONTRIBUTING.md` covers development. Update the matching page when behavior changes.
- `site/` — Website that presents Matryo, in English (`index.html`) and German (`de/index.html`). Plain files without a build. `.github/workflows/pages.yml` publishes them to GitHub Pages. Change both languages together, and keep `canonical`, `hreflang`, `og:` tags, the structured data, and `sitemap.xml` in step with the address. It must not load anything from other sites or store anything in the browser, since the footer and the privacy notice (`privacy/`, `de/datenschutz/`) say so. `scripts/site-screenshots.mjs` takes its pictures in both languages and themes from a temporary server with the content of `scripts/site-demo.mjs` (needs a build).
- `tests/` — Vitest unit tests (`access`, `accounts`, `attachments`, `auth`, `backups`, `boards`, `board-filter`, `board-sort`, `bulk`, `calendar`, `collaboration`, `compression`, `content`, `done`, `extension`, `image-uploads`, `import-content`, `inbox`, `label-colors`, `languages`, `links`, `markdown`, `mcp`, `my-work`, `organize`, `people`, `preview`, `public-links`, `push`, `reminders`, `reset`, `scheduled-backups`, `search`, `shortcuts`, `share-target`, `sharing`, `templates`, `thumbnails`, `trello`, `versions`, `visitor-votes`, `votes`).

## Conventions & Gotchas

- **Svelte 5 runes:** Use `$props`, `$state`, `$derived`, `$effect`. In modal `$effect`s, guard form/state initialization with a `wasOpen` flag so `invalidateAll()` refreshing props while the modal is open does not wipe one-time UI state (e.g. a newly generated bearer token or success message).
- **Access:** Server functions take the signed-in user (`Actor`) right after `db`. Check IDs from requests with `requireEntry`/`requireColumn`, and filter lists with `VISIBLE_BOARDS` or `user_id`. Answer `404` for items of other users. `tests/access.test.ts` lists every endpoint with its access scope and fails for new ones that are missing.
- **Shared boards:** `BoardDetail` and tree nodes carry `access`, `canManage`, and `owner` (null on own boards). Hide what the user cannot do, for example with `readOnly` in `BoardView`. Use `boardDetail.labels ?? labels`, since entries carry labels of the board's owner. Never show members the titles of boards around the shared one, or labels they cannot see in use.
- **Live updates:** Every function that changes boards, columns, entries, labels, or access calls `notifyEntry`, `notifyUser`, or `notifyOwnBoards` in its transaction. If the change affects who can see something, call it before and after, and `removeStalePeople` in between. Events carry IDs only, never content. Browser code sends changes through `apiRequest`, whose `X-Matryo-Client` header keeps a tab from reloading for its own changes. In browser tests, wait for `networkidle2`, since the stream never ends.
- **Votes:** Rules are columns of the board (`votes_on`, `vote_limit`, `votes_stack`) and arrive as `voting` in `BoardDetail`. Show votes only where `voting.enabled` is set, since they are kept while voting is off. Only votes on entries directly on the board that are not archived count towards the limit. Stricter rules must never block taking votes back. In the browser, change votes with `setVotes` of `BoardState`, which saves quick clicks one after the other. The public page has `PublicVotes` for that, since the first vote brings the cookie that the next ones need.
- **Activity log:** `logActivity` records nothing on boards that only the owner can see. Never write names of boards or columns into it that readers of that board might not see.
- **First admin:** `users.is_first_admin` marks the account that always stays an active admin. Its role must never change, and nothing may disable or delete it, or create a password reset link for it. Only `scripts/reset-password.mjs` can do that.
- **Deleted data:** `secure_delete` removes deleted content from the database file. The search index only marks words as deleted, and `cleanSearchIndex` removes them once a day. A new FTS5 table needs that too. Never use the option `secure-delete` of FTS5: it takes seconds for large boards, and damages the index in SQLite 3.54 and earlier, which Node.js still comes with.
- **Home board:** Clients call it `root`, but every user's Home has its own ID in the database. Convert with `toDbId`/`toApiId`, and recognize Home by `column_id IS NULL`. It can be a board or a collection, so never expect it to have more than one column.
- **IDs in paths:** Wrap IDs of boards, columns, entries, labels, and templates in `encodeURIComponent` when building API paths and links. Imports keep only UUIDs from the file, but older databases may hold other IDs, and one like `../admin/users/1` would lead to a different endpoint.
- **Earlier versions:** Everything that changes a title, text, or address has to go through `updateEntry`, or call `keepVersion` itself. When new people get to see an entry, call `hideVersions`, since versions were written before that.
- **Images:** Register files with `registerUpload` and call `syncEntryUploads` whenever entry text changes. A file's address alone must never give access to it.
- **Board data is shortened:** Board pages load entries with cut or empty `description` and a `summary`. Fetch `GET /api/entries/:id` before editing one. Send only changed fields plus `expectedRevision` (`409` if the entry changed elsewhere).
- **Deleting:** Entries and columns go through `moveToTrash`, and the UI offers undo. Do not add hard deletes outside the trash.
- **New tables for entries:** Rows that belong to an entry also have to go into the trash payload (`collectSubtree` and `applyRestore` in `trash.ts`) and the export, or a comment in the code says why not.
- **Browser bundle:** All zod schemas belong into `src/lib/server/schemas.ts`, never into `types.ts`, which client code uses too. The `eval` probe of zod violates the CSP (the smoke test checks this). Payload types such as `CreateEntryPayload` are derived from the schemas in `types.ts`, with type imports only.
- **Broken images:** Use `{@attach onImageError(…)}` from `src/lib/image-error.ts`. `onerror` attributes become inline handlers in server-rendered HTML, which the CSP blocks. A failed image must never change stored data.
- **Typography & layout preferences:** Use standard Tailwind font-size classes (`text-xs`, `text-sm`, `text-base`, `text-lg`, `text-xl`), not arbitrary `text-[Npx]`/`text-[Nrem]` values. Root font size (`small` 100% / `medium` 110% / `large` 125%) and card density (`minimal` / `standard` / `detailed`) are driven by `html[data-font-size]` and `html[data-card-layout]` in `src/app.css` and bootstrapped in `src/app.html` from `localStorage`.
- **Font:** IBM Plex Sans comes from `@fontsource-variable/ibm-plex-sans` and is served by the app, never by a font service. `body` uses 90% of its width (`font-stretch`), and rendered Markdown (`.md-prose`) the normal one. Its license has to be in every build (`static/licenses/ibm-plex-sans.txt`). The offline page and the extension keep the system font.
- **Safe areas:** The page reaches under notches and system bars (`viewport-fit=cover`). Place `fixed` elements with `--safe-top`, `--safe-right`, `--safe-bottom`, and `--safe-left`, and limit the height of dialogs with `--safe-height`, not `vh`.
- **Drag-and-drop & accessibility:**
  - Keep permanently visible `GripVertical` drag handles (`<button type="button">`) on cards, columns, and all sidebar tree rows (recursive `<Self>` calls in `SidebarTree.svelte` must forward keyboard-drag props).
  - Keyboard DnD: `Enter`/`Space` grabs or drops, arrow keys move (bidirectional between board canvas and sidebar), `Escape` cancels and restores focus, `Tab`/outside click/focus cancels without stealing focus.
  - Put `title` tooltips on `<button>`/`<a>`/`<input>` or on a `<span class="inline-flex shrink-0" title="...">` wrapping standalone Lucide SVGs (browsers ignore `title` directly on `<svg>`).
  - Never nest `<button>` inside `<a>` or `<button>`.
  - Keep `Board location` / `Column` / `Position` fields in `EntryModal.svelte` as the non-drag move path.
- **Limits on cards:** `EntryMeta` shows three labels and three people, then only counts them. Set `showAll` where there is space for everything. Parts of a card that the minimal layout leaves out have the class `entry-extra`.
- **Long names:** Text that can be cut (`truncate`) needs a `title` with the full text. A `<fieldset>` around it needs `min-w-0`, or it grows with the longest name.
- **Selection fields:** `src/app.css` gives every `<select>` its arrow and the space for it, since Safari draws a box of its own otherwise. Do not add an arrow or right padding to single ones.
- **Texts:** Never write visible text into the code, tooltips and `aria-label`s included. Add a message to `messages/en.json` and `de.json` and call it: `import { m } from '#lib/paraglide/messages.js'`, then `m.key({ name })`.
  - Write whole sentences with placeholders. Never build them from parts, since the word order differs between languages.
  - Use a plural message for counts (see `count_entries`), never `count === 1 ? … : …`.
  - Pass raw values such as `type: entry.type`, so other languages can choose the right article for them.
  - Markup inside a sentence is `{#strong}…{/strong}` in the message, rendered with `ParaglideMessage`.
  - Call messages when they are needed. Constants at the top of a module need a getter or a function, and zod checks `{ error: () => m.key() }`, or they keep the language of the first call.
  - Format dates and numbers with `getFormatLocale()` from `#lib/format-locale.js`. It has the region of the browser (`en-GB`), if the browser uses the language of the app. Texts have no regions, and English ones use American spelling.
  - Code must not depend on texts, so compare a status or an attribute instead. Do not store translated words either: the activity log keeps English field names, and `activity-text.ts` translates them.
  - German texts say "du", use straight quotes, and avoid words that name a gender ("Nur wer das Board besitzt"). They are longer, so check that buttons and fields still fit.
  - A new language needs a file in `messages/`, an entry in `project.inlang/settings.json`, `LanguagePreference`, `updateSettingsSchema`, and `LANGUAGE_OPTIONS`. `tests/languages.test.ts` checks that nothing is missing.
  - These stay in English: the extension, MCP tools, logs, the names of products, and details about damaged export files.
- **Wording:** Use **"Board"**, never "Sub-Board".
- **Privacy & security:**
  - Never store plaintext passwords, session tokens, or API bearer tokens.
  - Use `requireSession` for everything API tokens must never do, such as managing tokens, accounts, and imports. A new endpoint needs a session until it is added to `api-scopes.ts`, and `tests/access.test.ts` has to list the same scopes.
  - Every answer without a `Cache-Control` of its own gets `private, no-store` from `hooks.server.ts`. Set another one only for content that may stay on the device. Signing out sends `Clear-Site-Data: "cache"`, which deletes images from the browser.
  - Do not send bookmarked URLs to third-party favicon proxies (`/api/site-icon` downloads `${origin}/favicon.ico`, or else an icon named in the home page's HTML, and redirects the browser there only for private networks; `LinkFallbackPreview.svelte` keeps `referrerpolicy="no-referrer"`).
- **Docker & persistence:** `Dockerfile` uses `node:26-slim`, installs `pnpm@12` via `npm` (Node 26 does not bundle `corepack`), runs as `USER node`, and stores SQLite (`matryo.db` + WAL files), `uploads/`, `site-icons/`, and `thumbnails/` under `/app/data`. `sharp` is the only dependency with native code, so the `Dockerfile` installs the production dependencies for the platform of the image (`--cpu`). Never commit `data/` or `.env`.
- **Known static a11y baseline:** `pnpm a11y:static` reports two pre-existing items on `src/app.html` (`landmark-one-main`, `page-heading-one`). Do not introduce new findings. It misreads self-closing icons with an explicit `aria-hidden` as open elements; Lucide icons set that attribute themselves.

## Release Workflow

1. Set the same `version` in `package.json` and `extension/manifest.json`, even if the extension did not change. Use SemVer (`MAJOR.MINOR.PATCH`). For a prerelease such as `2.1.0-beta.1`, the manifest gets `"version": "2.1.0"` and `"version_name": "2.1.0-beta.1"`, because Chrome only allows numbers in `version`. Remove `version_name` again for the final release. `tests/extension.test.ts` and the release workflow check this.
2. Verify:
   ```bash
   pnpm format:check && pnpm lint && pnpm check && pnpm test && pnpm build && pnpm test:smoke && pnpm a11y
   ```
3. Commit, tag with leading `v`, and push:
   ```bash
   git add -A
   git commit -m "chore: release X.Y.Z"
   git tag -a vX.Y.Z -m "Matryo vX.Y.Z"
   git push origin main --tags
   ```
4. Publish the GitHub Release (UI or `gh release create vX.Y.Z --title "vX.Y.Z" --generate-notes`). Never name a separate extension version in the notes. Use one of these sentences:
   - "Update the browser extension: download `matryo-extension-vX.Y.Z.zip` below."
   - "The browser extension has only a new version number. You don't need to update it."
5. For Coolify deployments, ensure a persistent volume is mounted at `/app/data` and `ORIGIN`, `DATABASE_PATH`, `COOKIE_SECURE=true`, and (behind a proxy) `ADDRESS_HEADER=x-forwarded-for` / `PROTOCOL_HEADER=x-forwarded-proto` are set.
