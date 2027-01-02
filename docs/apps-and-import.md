# Apps and import

## Installing the app

You can install Matryo on phones and computers, so that it has its own icon and window. This needs an address with HTTPS (or `localhost`).

- **Android and computers:** Open Matryo in Chrome or Edge and choose **Install** or **Add to Home screen** in the menu. On computers, the address bar also has an icon for it.
- **iPhone and iPad:** Tap the share button in Safari and choose **Add to Home Screen**. You have to sign in once more in the app. Links to Matryo, such as invites, open in Safari.

The app can show [push messages](due-dates-and-inbox.md#push-messages). It needs a connection to the server. Without one, it only shows a page that says so. After an update of the server, Matryo offers to reload, or loads the new version with the next page you open.

### Saving pages from the phone

On Android, the installed app appears in the share menu of other apps. Share a page or a text with it, choose the board and the column, and save. Matryo remembers the place for the next time. An address becomes a link with a preview, and any other text becomes a card. Images and other files cannot be shared.

If Matryo is missing in the menu, open the app once. If that does not help, for example when you installed it before version 2.7.0, remove it and install it again.

iPhones and iPads do not offer web apps in the share menu. The **Shortcuts** app can fill the gap:

1. Create a shortcut, turn on **Show in Share Sheet** in its details, and let it receive URLs.
2. Add the action **URL Encode** for the shortcut input.
3. Add the action **Open URLs** with `https://matryo.example.com/share?url=` followed by the encoded text.

This opens Safari, so you have to be signed in there. The page also works as a bookmark: `https://matryo.example.com/share` shows an empty form.

## Browser extension

The Chrome extension saves the current tab to any board and refreshes missing link previews. See [its instructions](../extension/README.md) for installing and connecting it.

## AI assistants

Assistants that support the [Model Context Protocol](https://modelcontextprotocol.io) (MCP) can work with your boards. They can list and open boards, read entries with their comments, search, and see what is due. If you let them, they can also create entries, change or move them, and write comments. They cannot delete anything, share boards, or manage accounts. If an assistant changes a text in a way you do not want, you can go back to an [earlier version](user-guide.md#earlier-versions).

1. Create a token under **Settings → API tokens**. Choose **Read only** unless the assistant should change something, and **Read and write** otherwise.
2. Add a server of the type "HTTP" (also called "Streamable HTTP") with the address `https://matryo.example.com/api/mcp`, and send the token in the `Authorization` header.

For Claude Code, this is one command:

```bash
claude mcp add --transport http matryo https://matryo.example.com/api/mcp \
  --header "Authorization: Bearer mtr_…"
```

Many other programs use a configuration file like this one:

```json
{
  "mcpServers": {
    "matryo": {
      "type": "http",
      "url": "https://matryo.example.com/api/mcp",
      "headers": { "Authorization": "Bearer mtr_…" }
    }
  }
}
```

Assistants that only support signing in with OAuth cannot connect. Before you connect one, read [what it gets to see](security.md#ai-assistants).

## Export and import

Under **Settings → Import & export**, you can save your boards as a ZIP file, including images and [attached files](user-guide.md#files), and import such a file. JSON files from version 2.7.0 and older can be imported as well.

- The ZIP file contains the data in `matryo.json`, and images and files in folders, so you can also open them without Matryo.
- An export covers only your own boards, including comments with the names of their authors, but without earlier versions of entries and without votes of other people and visitors.
- An import replaces your boards, so other people lose access to boards you shared, and [public links](sharing.md#public-links) stop working for good.
- Imported comments of other people keep the name but are not linked to an account.
- Imported templates are private, even if you had made them available to everyone.

### From Trello or your browser

**Settings → Import & export → From other apps** adds content from other apps as a new board or collection in the first column of Home, or at its end if Home is a collection. Nothing else changes, and deleting the new board takes it all back.

There are two ways to import a Trello board:

- **Import directly from Trello** also copies the attached files. It is there once an admin has [added an API key](administration.md#direct-import-from-trello). Create a token with the link in the dialog, allow the access at Trello, and copy the token into Matryo. Then choose one of your open boards. For further boards, you do not need to enter the token again until you leave the page. Matryo asks Trello for a token that can read all boards of your account, cannot change them, and expires after one day. [Matryo does not store it](security.md#import-from-trello).
- **Import a Trello or bookmarks file** needs no token, and works with old exports, closed boards, and servers that cannot reach Trello. Open the menu of the board at Trello and choose **Print, export, and share → Export as JSON**. Every member of a board can do that. The export of your complete Trello account does not work, because it contains no cards.

For bookmarks, use the second way as well. Export them in the bookmark manager of your browser. Chrome, Edge, Firefox, and Safari all save the same kind of HTML file.

From Trello, Matryo takes over lists, cards with their descriptions, labels, due dates, comments, and archived cards. Checklists become task lists in the text of a card, and a longer description of the board becomes a card, too.

- Attached files are links to Trello at first. With a token, Matryo then copies one after the other and removes its link. Keep the page open until it is finished. If you stop or a file fails, its link stays, and the page lists it with the reason.
- Files also stay links if they are larger than your server allows, if a card has more than 100 of them, or if its text is too long for one entry. So do all files from a JSON file, which only contains their addresses. For cards on private boards, these links ask for a Trello account.
- Members, votes, custom fields, stickers, and backgrounds are left out.
- A JSON file only has the last 1000 actions on a board, so older comments are missing. With a token, Matryo reads all comments. Trello needs up to eight seconds for 1000 of them.
- Cards from archived lists go to the archive of the new board. Cards that are marked as complete get no due date, only a note of it, since Matryo would show them as overdue.
- Labels you have already are used if they have the same name.

Folders of bookmarks become collections. Matryo leaves out links that you have saved already, unless you untick that, and bookmarks that do not lead to a web page. The links have no preview images at first. Open one and choose **Refresh** to load its image.
