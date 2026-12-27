# Matryo Companion (Chrome Extension)

A lightweight Manifest V3 Chrome extension for Matryo with two features:

1. **Save Link:** Captures the active tab's URL, title, description, preview image, and YouTube/Vimeo embed info straight from your browser DOM and saves it to any board, column, or collection chosen from a filterable tree view.
2. **Refresh Data:** Select any board or collection from the tree view to refresh link previews using your real browser session (falls back to a temporary background tab when a direct fetch is blocked or missing Open Graph tags).

## Install (Unpacked)

1. Download `matryo-extension-vX.Y.Z.zip` from the [latest release](https://github.com/drubb/matryo/releases/latest) and unzip it into a folder that you keep. If you have cloned the repository, you can use its `extension/` folder instead.
2. Open `chrome://extensions` in Chrome.
3. Enable **Developer mode** (top right).
4. Click **Load unpacked** and select that folder.
5. Click the Matryo extension icon, click **⚙** if needed to set your Matryo server URL (default: `http://localhost:5173`), and either create a token for **Browser extension** under **Matryo → Settings → API tokens** and paste it as **Auth Bearer Token**, or make sure you are signed in to Matryo in Chrome.

With this scope, the token can only read boards, look up saved links, and create or update entries. Use a separate token for each browser, so you can revoke one without affecting the others.

## Update

The extension has the same version number as the Matryo release it belongs to. The release notes say whether you need to update it. Click **⚙** in the popup to see which version you have.

1. Replace the contents of your extension folder with those of the new zip, or pull the repository. Keep the folder in the same place, otherwise Chrome treats it as a new extension and you have to enter the server URL and token again.
2. Open `chrome://extensions` and click the reload icon of Matryo Companion.

## Development

`lib/url.js` is generated from `src/lib/url.ts` in the main project. Run `pnpm extension:sync` after changing the original.
