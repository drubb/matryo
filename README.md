# Matryo

[![Latest release](https://img.shields.io/github/v/release/drubb/matryo)](https://github.com/drubb/matryo/releases/latest)
[![CI](https://github.com/drubb/matryo/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/drubb/matryo/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/github/license/drubb/matryo)](LICENSE)

A self-hosted **nested Kanban** workspace for one person or several, each with their own private boards. Like Matryoshka dolls, any board can contain cards, links, collections, and more boards, nested as deeply as you need.

![A shared Matryo board in dark mode with nested boards, link previews, labels, due dates, assigned people, votes, and comments, next to the sidebar with own, shared, and public boards](docs/screenshot-2.13.0.png)

## Quick start

You need Docker. The image is available for `amd64` and `arm64`.

```bash
docker run -d \
  --name matryo \
  --restart unless-stopped \
  -p 3000:3000 \
  -v matryo_data:/app/data \
  -e ORIGIN=http://localhost:3000 \
  ghcr.io/drubb/matryo:latest
```

1. Open `http://localhost:3000`. Matryo asks for a one-time setup code.
2. Find the code with `docker logs matryo`.
3. Enter it and create your account. This first account is an admin and can invite other people.

`ORIGIN` must match the address in your browser, otherwise signing in fails. To run Matryo on a domain with HTTPS, on Coolify, or without Docker, see [Installation](docs/installation.md).

## Features

- Boards, collections, Markdown cards, and links with previews, all of which can be placed in any column of any board
- Drag-and-drop by mouse, touch, and keyboard, also between the board and the sidebar tree, with screen-reader announcements
- Colored labels, due dates, checklists, and a filter and sort orders on every board
- Search across all boards, including comments, with filters for type, label, due date, and status
- Keyboard shortcuts
- A page with everything that is due or assigned to you, across all boards, and a feed of due dates for your calendar app
- Entries that are done, marked by hand or by moving them to a column such as "Done"
- Actions for several entries at once: move, label, set a due date, mark as done, archive, and delete
- Archive, a trash that keeps deleted items for 30 days, and undo
- Duplicates, board templates with or without entries, and favorites
- Several accounts, each with a private Home, and boards that can be shared for viewing or editing
- Public links that show a board or collection to people without an account, with live updates and, if you like, votes
- Comments on cards and links
- Earlier versions of every text, with a comparison
- An inbox with reminders for due dates, and with assignments, comments, and boards that people share with you
- Votes for cards and links, with a limit for each person if you like, and sorting and filtering by them
- Live updates, assigned people, and an activity log on shared boards
- Push messages about new items in the inbox, on phones and computers
- Installable as an app on phones and computers, and in the share menu of Android
- Light and dark theme, three font sizes, and three card layouts
- Files of any type on cards and links
- Export and import as a ZIP file, including images and files
- Import of Trello boards and browser bookmarks
- Backups on a schedule or on demand, which can be restored in the app
- API tokens for scripts and the browser extension, each with its own scope and expiry date
- A built-in MCP server, so AI assistants can read your boards and, if you allow it, add to them
- A [Chrome extension](extension/README.md) that saves the current tab as a link

## Documentation

- [User guide](docs/user-guide.md): boards, entries, search, files, templates, and keyboard use
- [Sharing and working together](docs/sharing.md): access for other people, public links, and votes
- [Due dates and inbox](docs/due-dates-and-inbox.md): My work, calendar, reminders, and push messages
- [Apps and import](docs/apps-and-import.md): phones, browser extension, AI assistants, export, and import
- [Installation](docs/installation.md): Docker, Coolify, Node.js, environment variables, and reverse proxies
- [Administration](docs/administration.md): accounts, password resets, backups, and upgrades
- [Security and privacy](docs/security.md): how data is protected, and the limits of that
- [Browser extension](extension/README.md): installing, connecting, and updating it
- [Roadmap](docs/roadmap.md): ideas for future versions, with their value, effort, and dependencies
- [Contributing](CONTRIBUTING.md): development setup, scripts, and project structure

## Built with

[Svelte 5](https://svelte.dev/), [SvelteKit](https://svelte.dev/docs/kit), and [Tailwind CSS v4](https://tailwindcss.com/) on Node.js, with its built-in SQLite as the database.

## License

Released under the [MIT License](LICENSE). The font IBM Plex Sans has its own license, the [SIL Open Font License](static/licenses/ibm-plex-sans.txt).
