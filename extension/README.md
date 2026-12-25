# Matryo Companion (Chrome Extension)

A lightweight Manifest V3 Chrome extension for Matryo with two features:

1. **Save Link:** Captures the active tab's URL, title, description, preview image, and YouTube/Vimeo embed info straight from your browser DOM and saves it to any board, column, or collection chosen from a filterable tree view.
2. **Refresh Data:** Select any board or collection from the tree view to refresh link previews using your real browser session (falls back to a temporary background tab when a direct fetch is blocked or missing Open Graph tags).

## Install (Unpacked)

1. Open `chrome://extensions` in Chrome.
2. Enable **Developer mode** (top right).
3. Click **Load unpacked** and select this folder:
   `/home/drubb/Projekte/matryo/extension`
4. Click the Matryo extension icon, click **⚙** if needed to set your Matryo server URL (default: `http://localhost:5173`), and either paste the **Auth Bearer Token** generated in **Matryo → Settings → Browser Extension Token** or make sure you are signed in to Matryo in Chrome.
