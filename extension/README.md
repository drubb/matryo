# Matryo Companion (Chrome Extension)

A lightweight Manifest V3 Chrome extension for Matryo with two features:

1. **Save Link:** Captures the active tab's URL, title, description, preview image, and YouTube/Vimeo embed info straight from your browser DOM and saves it to any board, column, or collection chosen from a filterable tree view.
2. **Refresh Data:** Select any board or collection from the tree view to refresh link previews using your real browser session (falls back to a temporary background tab when a direct fetch is blocked or missing Open Graph tags).

## Install (Unpacked)

1. Clone this repository to your machine:
   ```bash
   git clone https://github.com/drubb/matryo.git
   ```
2. Open `chrome://extensions` in Chrome.
3. Enable **Developer mode** (top right).
4. Click **Load unpacked** and select the `extension/` folder inside your local copy of the repository.
5. Click the Matryo extension icon, click **⚙** if needed to set your Matryo server URL (default: `http://localhost:5173`), and either paste the **Auth Bearer Token** generated in **Matryo → Settings → Browser Extension Token** or make sure you are signed in to Matryo in Chrome.

The token can only read boards, look up saved links, and create or update entries.

## Development

`lib/url.js` is generated from `src/lib/url.ts` in the main project. Run `pnpm extension:sync` after changing the original.
