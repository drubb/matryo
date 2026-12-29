# User guide

## What boards are made of

Every account has a **Home** at the top. Everything else is nested inside it. Home starts as a board, and you can turn it into a collection as well.

| Item       | Purpose                                                                                                                              |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Board      | Columns next to each other, for work that moves through stages. It can be placed in any column of another board.                     |
| Collection | A grid without columns, for things that have no workflow. **More** above a board or collection turns one into the other.             |
| Card       | A title and Markdown text with highlighted code, Mermaid diagrams, tables, checklists, and images that you paste or upload.          |
| Link       | A bookmark that gets its title, description, and preview image from the page. YouTube and Vimeo videos can be played in the preview. |

Matryo tells you when you save a link that already exists, and can remove tracking parameters such as `utm_source` from its address. Preview images and site icons are stored on your server.

If a board becomes a collection, all entries stay, but its columns are gone. On the way back, you choose a template, and all entries go into its first column.

## Organizing

- Tag entries with colored labels, set a due date, and tick tasks directly in the preview. Cards show overdue dates and the progress of their tasks. If an entry has more than three labels or assigned people, its card shows the first three and how many there are in addition. Its dialog lists all of them.
- Assign entries to yourself to find them under **My work**, also without a due date. On shared boards, you can [assign other people](#working-together) as well.
- Filter a board by text, label, due date, assigned person, or [votes](#votes).
- The path above a board leads back to the boards around it. If it is long, the **…** button shows the part in the middle.
- Mark boards, collections, columns, cards, or links as favorites to reach them from the sidebar.
- Archive finished entries to clear a board without losing them. **More → Archive** above the board lists them.
- Deleted entries, columns, and boards stay in the trash for 30 days. You can undo a deletion right away from the notification.

## Search

The search field in the sidebar filters the tree and finds entries on all boards you can see, by title, text, address, and comments. The button next to it opens a dialog with more room and with filters for type, label, and due date. Filters also work without a search term, for example to list everything with a certain label.

Labels are matched by name. If several people use a label called "Urgent", you find the entries of all of them on the boards you share. Archived entries are found as well and marked as such, entries in the trash are not.

## Files

Cards and links can have files of any type. Use **Attach files** in the dialog of an entry, or drop or paste files into it. They are stored right away, without saving the entry. Images that you drop or paste into the text of a card become part of the text instead. Matryo makes large ones smaller, converts them to WebP, and removes data such as the place where a photo was taken. Attach an image as a file to keep it exactly as it is.

- Each file can have up to 25 MB, unless your admin has set another limit. An entry can have up to 100 files.
- Files are only offered as a download and never open inside Matryo, because some types could contain harmful scripts. Everyone who can see the entry can download them, including visitors with a [public link](#public-links), and editors can add and remove them.
- You can undo removing a file right away. Files of deleted entries come back with them from the trash.
- The search does not cover the names or the content of files.

## Comments

You can write comments on cards and links, on private boards as well, for example to keep dated notes. If you share the board later, everyone with access can read them.

If an entry was changed elsewhere while you were editing it, Matryo asks before anything is overwritten.

## Earlier versions

When the title, text, or address of an entry is changed, Matryo keeps the version from before, also on private boards. **Earlier versions** at the bottom of the entry's dialog lists them with the time, the person, and the name of the API token if one was used, such as that of an [AI assistant](#ai-assistants). Open a version to see what has changed since then. **Use this version** puts it into the form, and saving stores it like any other change.

- Changes by the same person within 10 minutes count as one. Matryo keeps up to 50 versions of each entry.
- Labels, due dates, and comments are not part of a version.
- On shared boards, editors only see versions from the time since they got access. An entry that moves to the board of another person arrives there without its versions.
- Owners can delete the earlier versions of an entry, for example after pasting a password by accident. Older backups still contain them.

## My work

**My work** at the top of the sidebar collects entries from all boards you can see, including those shared with you:

- Everything with a due date, as **Overdue**, **Today**, **Next 7 days**, and **Later**. The time zone of your browser decides what is due today.
- Entries that are assigned to you but have no due date.

Click an entry to open it on its board. If any of the entries are on shared boards, you can limit those to the ones assigned to you. Your browser remembers the choice.

Matryo does not know whether an entry is done, so it stays on the page until you archive it, delete it, or remove its date and your assignment. Archived entries and everything inside archived boards are left out.

### In your calendar

Calendar apps can show everything with a due date next to your other appointments.

1. Open **Settings → API tokens**, enter a name, choose **Calendar feed**, and create the token.
2. Copy the address. If you only want to see entries on shared boards that are assigned to you, tick the box below it first.
3. Subscribe to the address in your calendar app, for example with "From URL" in Google Calendar or "Add Subscription Calendar" on an iPhone.

Each entry is an event that lasts all day and links to its board. The app decides how often it looks for changes, which can take a day in Google Calendar. Services such as Google Calendar read the feed from their own servers, so your instance has to be reachable from the internet for them. Changes in the calendar do not reach Matryo.

Everyone who knows the address can read these entries, so [treat it like a password](security.md#calendar-feeds). To make it useless, revoke the token.

## Inbox

The bell at the top of every page opens your inbox and shows how many new items it has. An item appears when [something is due](#reminders), or when somebody else

- assigns you to an entry,
- comments on an entry that you created, are assigned to, or have commented on,
- shares a board with you or changes your access to it.

Click an item to open what it is about. That also marks it as read. Several comments on the same entry are one item until you have read it, and an assignment that ends before you have read about it disappears again.

In the settings, you can choose which of these events appear in your inbox. Items are deleted after 90 days, and right away if you can no longer see the entry. Entries from before version 2.9.0 do not always tell who created them. In that case, the owner of the board gets the item.

### Reminders

Matryo reminds you of due dates with an item in your inbox, for entries that are assigned to you and for unassigned entries on your own boards. This happens once a day at 9 AM. In the settings, you can choose another hour and get the reminder up to two weeks before the date, or turn reminders off.

- Each date causes one reminder. If you change the date, you get a new one. There is none for a date that you set for the same day after the reminders were sent, and none for dates in the past.
- Archived entries and everything inside archived boards cause no reminders.
- Reminders need your time zone. Matryo takes it from your browser when you open it for the first time, and you can change it in the settings, for example after moving.
- If the server was off, it makes up for missed reminders when it starts again.

### Push messages

Phones and computers can show new items of the inbox as a message, also while Matryo is closed. This is off until you turn it on for a device: open Matryo there, go to **Settings → Notifications**, choose **Turn on**, and allow messages when the browser asks. The first message confirms that it works.

- **Android and computers:** This works in the browser and in the [installed app](#installing-the-app).
- **iPhone and iPad:** Install the app first (iOS 16.4 or later), and turn messages on there. They do not work in Safari itself.
- Click a message to open the entry. This also marks the item as read. If more than three items arrive at once, you get one message for all of them.
- The settings list all devices that get messages. You can remove one that you no longer use from any other device.
- Messages end when you sign out. Every sign-in ends after 30 days, and so do the messages. They continue when you sign in again in the same browser.

Push messages need an address with HTTPS. They go through the service of the browser's vendor, which [cannot read them](security.md#push-messages).

## Moving things

Drag cards, columns, boards, and collections by their handle, also between the board and the sidebar tree. You can set the board, column, and position of an entry in its dialog as well.

On a phone or tablet, put your finger on the handle and move it right away. Near the edge of the screen or of a column, the board scrolls along. For longer distances, it is easier to tap the pencil and choose the board and column in the dialog.

### Sorting

The list with the arrows above a board sorts the entries in every column by due date, title, or the time they were added or changed and, where voting is turned on, by [votes](#votes). This only changes what you see. The order set by hand stays as it is and comes back with **Manual order**. Your browser remembers the choice for each board.

While a board is sorted, you can still move entries to another column, where they go to the end of the manual order. Moving them up or down inside a column only works in the manual order.

### Duplicating

**Duplicate** in the dialog of an entry adds a copy right below it. The copy of a board or collection contains everything inside it, up to 2000 entries. Labels, due dates, images, and files are copied as well. Comments, votes, earlier versions, assigned people, favorites, and archived entries are not, and neither are the people a board inside it is shared with.

### Several entries at once

Choose **Select** above a board, or press `X` while a card has the focus. Every entry then has a checkbox, and a click anywhere on it selects it. The checkbox in the header of a column selects all entries in it, and **Select all** those on the whole board. If you use the filter, only the entries it shows are selected and changed.

You can move the selection to a column on any board, add and remove labels, set or remove the due date, archive it, or delete it. An action applies to all entries or, if one of them cannot be changed, to none. Archiving and deleting can be undone from the notification. **Done** or `Escape` ends the selection.

### With the keyboard

| Key                | Action                                                          |
| ------------------ | --------------------------------------------------------------- |
| `Enter` or `Space` | On a drag handle: pick the item up, then drop it                |
| Arrow keys         | Move the picked-up item, also between the board and the sidebar |
| `Escape`           | Cancel and return to where you started                          |
| `Tab`              | Cancel and move on to the next element                          |

Screen readers announce each step of a move.

## Keyboard shortcuts

| Key                       | Action                                                                    |
| ------------------------- | ------------------------------------------------------------------------- |
| `Ctrl`/`Cmd` + `K` or `/` | Search on all boards                                                      |
| `N`                       | Add an entry to the column that has the focus, otherwise to the first one |
| `F`                       | Filter the board                                                          |
| `X`                       | Select the entry that has the focus, and then more of them                |
| `?`                       | Show all shortcuts                                                        |
| `Ctrl`/`Cmd` + `]` or `[` | In the Markdown editor: indent or outdent                                 |
| `Ctrl`/`Cmd` + `Enter`    | In a comment: send it                                                     |

Single keys do nothing while you are typing or while a dialog is open. If they get in your way, for example with speech input, turn them off under **Settings → Appearance → Shortcuts**.

## Templates

With **More → Save as template** above a board, you save its columns, with their names and order, as a template. You can use it for new boards and when you turn a collection into a board.

If you tick **Include the entries on this board**, new boards also start with its cards, links, collections, and boards. That suits work that repeats, such as the checklist for a new project. All tasks are open again. Due dates and everything that a [duplicate](#duplicating) leaves out are missing. A collection that becomes a board only gets the columns. To change a template, save the board again and delete the old one.

Templates are private. To offer one to all users, tick **Make available to everyone** when you save it, or **Available to everyone** later under **Templates**. Others can then use it for their boards and see who it is from. Only you can take it back, and only you or an admin can delete it. Boards that were made from it stay as they are. If the template contains entries, all users can read them and download their files, even if they cannot see the board it was made from. The option appears as soon as there is a second account.

## Votes

Votes help to choose from a list, for example of ideas or tasks, alone or together with others. Voting is off at first. Everyone who can edit a board can turn it on with **More → Voting** above the board:

- **Limit the votes of each person** gives everyone the same number of votes for the whole board, up to 100. The number of votes you have left is shown above the board. Without a limit, everyone can give one vote to each entry.
- **Allow several votes for one entry** lets people use their votes as they like, for example two for one card and one for each of three others. This needs a limit.

Cards and links can get votes, boards and collections cannot. Click the thumb on a card or in its dialog to vote, and again to take the vote back. If several votes are allowed, use **−** and **+** instead. In the minimal card layout on a touch screen, vote in the dialog. Cards show the votes of all people together, and the dialog shows who they are from. [Visitors](#votes-from-visitors) with a public link can vote too, if you allow it. The board can be [sorted](#sorting) by votes and filtered for entries with or without them.

- Boards and collections inside a board have their own settings and their own votes.
- Votes on archived and deleted entries do not count, so you can use them again. If you restore such an entry, its votes come back as well.
- If you lower the limit or turn voting off, existing votes stay. People with too many votes have to take some back before they can vote again.
- **Remove all votes** starts a new round. It affects everyone, includes archived entries, and cannot be undone.

## Sharing boards

Open a board and click **Share** to give other users access to it and everything inside it. Home itself cannot be shared.

| Access   | Allows                                                                                                                                            |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Can view | Open boards, cards, links, and the archive, mark favorites, and vote                                                                              |
| Can edit | Also create, change, move, duplicate, and delete everything inside the board, but not move, archive, duplicate, or delete the shared board itself |
| Owner    | Also share the board, take away access, and move items out of it. Boards belong to the user whose Home they are in, never to admins               |

- Shared boards appear under **Shared with me** in the sidebar and in the browser extension. You can leave them at any time.
- Access given on a nested board adds to the access from the boards around it. It can be raised there, but not reduced.
- Everyone with access can see who else has it. To share boards, all signed-in users can see the names of the active accounts.
- Deleted items go to the trash of the owner. Whoever deleted them can undo that right away, and restored boards are shared again as before.
- Labels belong to the owner. Editors can assign the ones that are already used on the boards they can see.
- Moving something to a board of another user makes that user the owner. Matryo asks before it does that.

### Public links

A public link shows a board or collection to people without an account. Open it, click **Share**, and then **Create public link**. Only the owner can do this, and Home cannot have a public link.

- Everyone who has the link can view the board **and everything inside it**, including nested boards, images, and attached files. The link works in any browser and can be passed on.
- Visitors can only vote, and only if you [allow it](#votes-from-visitors). They do not see comments, people, the activity log, archived entries, or the boards around it.
- Changes on the board appear for visitors on their own, within a few seconds.
- Under **Last day** you can choose when the link ends. Without a day, it works until you revoke it.
- Your public boards are listed under **Public boards** in the sidebar, where you can copy or revoke their links. The **Share** dialog can do the same.
- A revoked link never works again. A new one gets a different address.
- Everyone with access to the board sees above it that it is public, also on the boards inside it.

A link keeps working if you move or archive the board. It ends when the board moves to another user, and it pauses while the board is in the trash. Copies, templates, and exports do not contain it. Read about [what to keep in mind](security.md#public-links) before you share a link.

#### Votes from visitors

Turn on **Visitors can vote** in the **Share** dialog to let people vote without an account. It applies to the board and the boards inside it, but only where [voting](#votes) is turned on. Without it, visitors do not see any votes.

- The rules of the board apply to visitors as well, for example the limit for each person.
- Visitors see how many votes an entry has, but never who they are from. You see the names of members and the number of visitors.
- Matryo recognizes visitors by a cookie, which it only sets with the first vote. In another browser, the same person can vote again. Use this for ideas and feedback, not for binding decisions.
- People who are signed in and have access to the board vote with their account. If they voted in the same browser before they signed in, these votes move to the account, so members of the board then see their name. Votes for the same entry are not added up, and the limit of the board still applies.
- **Remove all votes** also removes those of visitors. If you revoke the link, they stay.

## Working together

This is how people work together on a shared board:

- Changes by others appear on their own. While you drag something or have a dialog open, they wait until you are done.
- Everyone with access to a board can be assigned to the cards, links, and boards in it. An assignment ends when the person loses access.
- Editors and the owner can comment on cards and links, and viewers can read along. Authors can change and delete their comments, and the owner of the board can delete all of them.
- Everyone with access, including viewers, can [vote](#votes) for cards and links once voting is turned on. The votes of a person end when they lose access.
- **More → Activity** above the board lists who added, changed, moved, archived, deleted, or commented on something, for 90 days. It starts when a board is shared, and new members only see what happened since they joined.

The [inbox](#inbox) tells you what concerns you.

## Appearance

Matryo is available in English and German. It follows the language of your browser until you choose one under **Settings → Appearance**. Dates and times follow the region of your browser, such as British English, if the browser uses the same language as Matryo. Boards, cards, and names of columns stay as they were written. The browser extension and answers to requests with an API token are in English.

On the same page, choose the size of the text and how much the cards on a board show. Changes are saved right away.

| Card layout | Shows                                                                                                                               |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Minimal     | The title and small details such as the due date. Labels are colored dots, and links have no image. Videos do not play on the board |
| Standard    | Also two lines of the text, and images                                                                                              |
| Detailed    | Titles with up to two lines, and four lines of the text                                                                             |

On phones and tablets, minimal cards only have the button that opens the entry. To mark a card as a favorite there, use another layout.

The theme can be light, dark, or follow your system. You find it at the top of every page.

## Installing the app

You can install Matryo on phones and computers, so that it has its own icon and window. This needs an address with HTTPS (or `localhost`).

- **Android and computers:** Open Matryo in Chrome or Edge and choose **Install** or **Add to Home screen** in the menu. On computers, the address bar also has an icon for it.
- **iPhone and iPad:** Tap the share button in Safari and choose **Add to Home Screen**. You have to sign in once more in the app. Links to Matryo, such as invites, open in Safari.

The app can show [push messages](#push-messages). It needs a connection to the server. Without one, it only shows a page that says so. After an update of the server, Matryo offers to reload, or loads the new version with the next page you open.

### Saving pages from the phone

On Android, the installed app appears in the share menu of other apps. Share a page or a text with it, choose the board and the column, and save. Matryo remembers the place for the next time. An address becomes a link with a preview, and any other text becomes a card. Images and other files cannot be shared.

If Matryo is missing in the menu, open the app once. If that does not help, for example when you installed it before version 2.7.0, remove it and install it again.

iPhones and iPads do not offer web apps in the share menu. The **Shortcuts** app can fill the gap:

1. Create a shortcut, turn on **Show in Share Sheet** in its details, and let it receive URLs.
2. Add the action **URL Encode** for the shortcut input.
3. Add the action **Open URLs** with `https://matryo.example.com/share?url=` followed by the encoded text.

This opens Safari, so you have to be signed in there. The page also works as a bookmark: `https://matryo.example.com/share` shows an empty form.

## Export and import

Under **Settings → Data & backup**, you can save your boards as a ZIP file, including images and [attached files](#files), and import such a file. JSON files from version 2.7.0 and older can be imported as well.

- The ZIP file contains the data in `matryo.json`, and images and files in folders, so you can also open them without Matryo.
- An export covers only your own boards, including comments with the names of their authors, but without earlier versions of entries and without votes of other people and visitors.
- An import replaces your boards, so other people lose access to boards you shared, and [public links](#public-links) stop working for good.
- Imported comments of other people keep the name but are not linked to an account.
- Imported templates are private, even if you had made them available to everyone.

### From Trello or your browser

**Settings → Data & backup → Import from Trello or bookmarks** adds content from other apps as a new board or collection in the first column of Home, or at its end if Home is a collection. Nothing else changes, and deleting the new board takes it all back.

- **Trello:** Open the menu of the board and choose **Print, export, and share → Export as JSON**. Every member of a board can do that.
- **Bookmarks:** Export them in the bookmark manager of your browser. Chrome, Edge, Firefox, and Safari all save the same kind of HTML file.

From Trello, Matryo takes over lists, cards with their descriptions, labels, due dates, comments, and archived cards. Checklists become task lists in the text of a card, and a longer description of the board becomes a card, too.

- Attached files stay with Trello, because its export only contains their addresses. The card gets a link to them. For cards on private boards, the link asks for a Trello account.
- Members, votes, custom fields, stickers, and backgrounds are left out.
- Trello only exports the last 1000 actions on a board. Older comments are missing from the file.
- Cards from archived lists go to the archive of the new board. Cards that are marked as complete get no due date, only a note of it, since Matryo would show them as overdue.
- Labels you have already are used if they have the same name.

Folders of bookmarks become collections. Matryo leaves out links that you have saved already, unless you untick that, and bookmarks that do not lead to a web page. The links have no preview images at first. Open one and choose **Refresh** to load its image.

## Browser extension

The Chrome extension saves the current tab to any board and refreshes missing link previews. See [its instructions](../extension/README.md) for installing and connecting it.

## AI assistants

Assistants that support the [Model Context Protocol](https://modelcontextprotocol.io) (MCP) can work with your boards. They can list and open boards, read entries with their comments, search, and see what is due. If you let them, they can also create entries, change or move them, and write comments. They cannot delete anything, share boards, or manage accounts. If an assistant changes a text in a way you do not want, you can go back to an [earlier version](#earlier-versions).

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
