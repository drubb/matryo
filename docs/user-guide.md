# User guide

This page covers the daily work with boards. There are separate pages for more:

- [Sharing and working together](sharing.md): access for other people, public links, and votes
- [Due dates and inbox](due-dates-and-inbox.md): My work, calendar, reminders, and push messages
- [Apps and import](apps-and-import.md): phones, browser extension, AI assistants, export, and import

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
- Assign entries to yourself to find them under **My work**, also without a due date. On shared boards, you can [assign other people](sharing.md#working-together) as well.
- Mark entries as [done](#done), by hand or by moving them to a certain column.
- Filter a board by text, label, due date, status, assigned person, or [votes](sharing.md#votes).
- The path above a board leads back to the boards around it. If it is long, the **…** button shows the part in the middle.
- Mark boards, collections, columns, cards, or links as favorites to reach them from the sidebar.
- Archive finished entries to clear a board without losing them. **More → Archive** above the board lists them.
- Deleted entries, columns, and boards stay in the trash for 30 days. You can undo a deletion right away from the notification.

## Done

Every entry can be done: cards, links, collections, and boards. Click the check mark that appears on a card, or tick **Done** next to the due date in its dialog. The entry stays where it is and gets a green check mark. Its due date is no longer overdue, and it leaves [My work](due-dates-and-inbox.md#my-work) and the reminders. To take the mark back, do the same again. A board that is done says nothing about what is inside it.

A column can do this for you. Click the check mark next to its name, and entries become done when you move them there or add them. They are open again when you move them back to another column of the same board. If the column already has open entries, Matryo asks whether to mark them as well. In the dialog of an entry, **Done** changes as soon as you choose such a column. You can still change each entry by hand. If you turn the check mark of a column off, its entries stay as they are.

In new boards with the usual columns, **Done** is such a column from the start. Columns from before version 2.17.0 only become one when you click their check mark.

## Moving things

Drag cards, columns, boards, and collections by their handle, also between the board and the sidebar tree. You can set the board, column, and position of an entry in its dialog as well.

On a phone or tablet, put your finger on the handle and move it right away. Near the edge of the screen or of a column, the board scrolls along. For longer distances, it is easier to tap the pencil and choose the board and column in the dialog.

### Sorting

The list with the arrows above a board sorts the entries in every column by due date (what is done comes last), title, or the time they were added or changed and, where voting is turned on, by [votes](sharing.md#votes). This only changes what you see. The order set by hand stays as it is and comes back with **Manual order**. Your browser remembers the choice for each board.

While a board is sorted, you can still move entries to another column, where they go to the end of the manual order. Moving them up or down inside a column only works in the manual order.

### Duplicating

**Duplicate** in the dialog of an entry adds a copy right below it. The copy of a board or collection contains everything inside it, up to 2000 entries. Labels, due dates, images, and files are copied as well. All copies start as not done. Comments, votes, earlier versions, assigned people, favorites, and archived entries are left out, and a board inside the copy is not shared with anyone.

### Several entries at once

Choose **Select** above a board, or press `X` while a card has the focus. Every entry then has a checkbox, and a click anywhere on it selects it. The checkbox in the header of a column selects all entries in it, and **Select all** those on the whole board. If you use the filter, only the entries it shows are selected and changed.

You can move the selection to a column on any board, add and remove labels, set or remove the due date, mark it as done or not done, archive it, or delete it. An action applies to all entries or, if one of them cannot be changed, to none. Archiving and deleting can be undone from the notification. **End selection** or `Escape` leaves this mode.

### With the keyboard

| Key                | Action                                                          |
| ------------------ | --------------------------------------------------------------- |
| `Enter` or `Space` | On a drag handle: pick the item up, then drop it                |
| Arrow keys         | Move the picked-up item, also between the board and the sidebar |
| `Escape`           | Cancel and return to where you started                          |
| `Tab`              | Cancel and move on to the next element                          |

Screen readers announce each step of a move.

## Search

The search field in the sidebar filters the tree and finds entries on all boards you can see, by title, text, address, and comments. The button next to it opens a dialog with more room and with filters for type, label, due date, and status. Filters also work without a search term, for example to list everything with a certain label.

Labels are matched by name. If several people use a label called "Urgent", you find the entries of all of them on the boards you share. Archived entries are found as well and marked as such, entries in the trash are not.

## Files

Cards and links can have files of any type. Use **Attach files** in the dialog of an entry, or drop or paste files into it. They are stored right away, without saving the entry. Images that you drop or paste into the text of a card become part of the text instead. Matryo makes large ones smaller, converts them to WebP, and removes data such as the place where a photo was taken. Attach an image as a file to keep it exactly as it is.

- Each file can have up to 25 MB, unless your admin has set another limit. An entry can have up to 100 files.
- Files are only offered as a download and never open inside Matryo, because some types could contain harmful scripts. Everyone who can see the entry can download them, including visitors with a [public link](sharing.md#public-links), and editors can add and remove them.
- You can undo removing a file right away. Files of deleted entries come back with them from the trash.
- The search does not cover the names or the content of files.

## Comments

You can write comments on cards and links, on private boards as well, for example to keep dated notes. If you share the board later, everyone with access can read them.

If an entry was changed elsewhere while you were editing it, Matryo asks before anything is overwritten.

## Earlier versions

When the title, text, or address of an entry is changed, Matryo keeps the version from before, also on private boards. **Earlier versions** at the bottom of the entry's dialog lists them with the time, the person, and the name of the API token if one was used, such as that of an [AI assistant](apps-and-import.md#ai-assistants). Open a version to see what has changed since then. **Use this version** puts it into the form, and saving stores it like any other change.

- Changes by the same person within 10 minutes count as one. Matryo keeps up to 50 versions of each entry.
- Labels, due dates, comments, and whether the entry is done are not part of a version. Images that only occur in an earlier version stay on the server.
- On shared boards, editors only see versions from the time since they got access. An entry that moves to the board of another person arrives there without its versions.
- Owners can delete the earlier versions of an entry, for example after pasting a password by accident. Older backups still contain them.

## Templates

With **More → Save as template** above a board, you save its columns as a template, with their names, their order, and whether they [mark entries as done](#done). You can use it for new boards and when you turn a collection into a board.

If you tick **Include the entries on this board**, new boards also start with its cards, links, collections, and boards. That suits work that repeats, such as the checklist for a new project. All entries and tasks are open again. Due dates and everything that a [duplicate](#duplicating) leaves out are missing. A collection that becomes a board only gets the columns. You cannot change entries in a template. To replace them, save the board again and delete the old template.

**Templates → New template** creates one without a board, just from the titles of its columns.

Under **Templates → Edit template**, you change the name, the description, and the columns of your templates: add and remove columns, rename them, move them up or down, and choose which ones mark entries as done. Entries in the template stay in their column, and go with it if you remove it. Boards that were made from the template stay as they are.

Templates are private. To offer one to all users, tick **Make available to everyone** when you save it, or **Available to everyone** later under **Templates**. Others can then use it for their boards and see who it is from. Only you can change it or take it back, and only you or an admin can delete it. Boards that were made from it stay as they are. If the template contains entries, all users can read them and download their files, even if they cannot see the board it was made from. The option appears as soon as there is a second account.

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
