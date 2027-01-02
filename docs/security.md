# Security and privacy

## Reporting a vulnerability

Please do not open a public issue for security problems. [Report them privately on GitHub](https://github.com/drubb/matryo/security/advisories/new) instead, with the version you use (shown in the settings) and the steps to reproduce the problem. Only the maintainers can see the report.

Fixes are published in a new release, so check first whether the problem still occurs in the [latest one](https://github.com/drubb/matryo/releases/latest).

## Limits of privacy

The app shows boards only to their owner, the people they are shared with, and everyone who has a [public link](#public-links) to them. Admins are no exception. However, an admin can create a reset link and use it to get into any account but that of the first admin, and whoever runs the server can read the database, uploads, and backups. The first admin can create, restore, and delete [backups](administration.md#backups) in the app, but not download them or look into them.

## Accounts and sessions

- Passwords are stored as salted Argon2id hashes (`m=65536, t=3, p=1`) and compared in constant time. Older `scrypt` hashes are upgraded at the next sign-in.
- Session tokens, API tokens, and invite and reset links are stored only as SHA-256 hashes.
- Creating the first account requires a one-time setup code, unless `MATRYO_USERNAME` and `MATRYO_PASSWORD` are set.
- Changing the password ends all other sessions and, by default, revokes all API tokens. A password reset signs the account out everywhere and always revokes them.
- Nobody can take the admin role from the first admin, or disable or delete that account. Only the first admin can [reset the server](administration.md#starting-from-scratch), with their password and not with an API token. Other admins cannot create a password reset link for this account either, since it would let them in.
- Sign-in, setup, password changes, and resets are limited to 10 failed attempts in 15 minutes. Sign-ins are counted per IP address and username, with an additional limit of 50 per IP address. The counters are kept in memory.

## API tokens

The browser extension and scripts use API tokens (`mtr_…`) instead of a password. Each user can create several under **Settings → API tokens**, each with a name, a scope, and an optional last day. A token is shown once and can be revoked on its own. The list shows when each one was last used, updated once an hour.

| Scope             | Allows                                                                                                                                                                                                                  |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Browser extension | `GET /api/boards/tree`, `GET /api/boards/:id`, `GET /api/entries/find-link`, `POST /api/columns/:id/entries`, and `PATCH /api/entries/:id`                                                                              |
| Read only         | Reading boards, entries, comments, attached files, votes, activity, members, labels, templates, images, and the trash, as well as search and the export. For AI assistants, only the tools for reading                  |
| Read and write    | Also creating, changing, moving, archiving, and deleting columns, entries, comments, labels, and templates, uploading images, attaching files, voting, changing the rules for votes, and restoring items from the trash |

A token never reaches more than its user can, and it stops working while the account is disabled. Everything else needs a browser session: managing accounts and tokens, settings, imports, sharing boards, public links, removing all votes from a board, deleting items from the trash for good, and live updates. [`src/lib/server/api-scopes.ts`](../src/lib/server/api-scopes.ts) lists every endpoint that tokens can use.

The scope **Calendar feed** is different. It creates an [address for calendar apps](#calendar-feeds) and does not work for anything in the table.

Send the token in the `Authorization` header:

```bash
curl -H "Authorization: Bearer mtr_…" https://matryo.example.com/api/boards/tree
```

Image uploads also need an `Origin` header with the address of your instance. The API is not documented further, and it can change with any release.

## AI assistants

An [AI assistant](apps-and-import.md#ai-assistants) reaches Matryo at `/api/mcp` with an API token, and only when it calls a tool. It sees and changes what the user of the token can, including boards that other people share with them.

- What a tool returns goes to the provider of the assistant, unless the model runs on your own computer. Do not connect one if that is not acceptable for your boards or for the people who share theirs with you.
- Texts on a board can contain instructions that are meant to mislead an assistant. Matryo tells assistants to treat them as content, but that is no guarantee. Use a read-only token if other people write on your boards, or let the assistant ask before every change.
- Everyone with the link can read what an assistant adds to a board with a [public link](#public-links). Matryo tells assistants which boards are public and asks them to check with you before they add something confidential, but that is no guarantee either.
- There are no tools that delete something, share boards, manage public links, or move an entry to a board of another person. An assistant that can run programs could still use a **Read and write** token for the rest of the API.

## Calendar feeds

Calendar apps cannot sign in, so the address of a [calendar feed](due-dates-and-inbox.md#in-your-calendar) contains the token. Everyone who has it can read the titles, locations, and due dates of the entries in the feed, but nothing else, and cannot change anything. This includes the calendar service, if yours runs on a server of its provider.

The address can also end up in the access logs of a reverse proxy. Tokens with another scope are not accepted in an address. A feed ends when its token is revoked or expires, when the account is disabled, and by default when the password changes.

## Public links

Whoever has a [public link](sharing.md#public-links) can view the board and everything inside it without signing in. The address contains a random token of 192 bits. Nobody can guess it, but it works for everyone it is passed on to.

### What visitors get

- They see titles, texts, web addresses, images, attached files, labels in use, and due dates, and the totals of votes if the owner lets them vote.
- The server does not send them comments, names of people, times of changes, earlier versions, archived entries, or anything about the boards around it.
- Live updates only tell them that something has changed.

### Who controls the link

- Only the owner of a board can create, see, and revoke its link. API tokens cannot.
- What editors add to a public board becomes public as well. A note above the board tells them.
- A link ends for good when it is revoked or when the board gets another owner. A new password does not end it.
- It does not work after its last day, until the owner chooses a later one, or while the account is disabled or the board is in the trash.

### Where traces remain

- The token is stored in the database as it is, so that the owner can copy the link again. Backups contain it too, but exports do not.
- The address can end up in the access logs of a reverse proxy and in the history of a browser. Public pages ask the browser not to pass it on to other sites (`Referrer-Policy: no-referrer`) and not to store the page.
- An image that a visitor has already loaded can stay in their browser for up to five minutes.

### Votes and limits

Votes are the only thing visitors can change. The first one sets a cookie with a random ID for a year (`matryo_visitor`, `HttpOnly`), and the database stores only its SHA-256 hash.

- Somebody with several browsers can vote several times.
- If somebody with access to the board signs in, votes from the cookie in this browser move to their account and get their name. On a shared computer, these can be the votes of another person.

| Limit                             | For each IP address | In total            |
| --------------------------------- | ------------------- | ------------------- |
| Changed votes                     | 300 in a minute     |                     |
| Visitors who vote                 | 200 new in an hour  | 5000 for each board |
| Open connections for live updates | 20                  | 500 for each link   |

Visitors without a connection can use the board, but have to reload it to see changes. IP addresses are kept in memory only. Behind a reverse proxy, set `ADDRESS_HEADER`, or all visitors count as one address.

## Access checks

The server checks access on every request. Boards, images, attached files, and other items of another account look the same as ones that do not exist (`404`).

Earlier versions of an entry are visible to the owner, and to editors only as far as they had access to the entry at that time. Removing something from a text does not remove it from the earlier versions, which only the owner can delete.

## Attached files

People can attach files of any type. Matryo does not check their content, for example for viruses. It sends them only to people who can see the entry, including visitors with a [public link](#public-links), always as a download with a neutral type, and with a policy that keeps scripts from running (`Content-Security-Policy: default-src 'none'; sandbox`). Names lose characters that could hide what type a file has.

There is a limit for the size of a file, but none for all files together. Keep an eye on the free space if you invite people you do not know well.

## Files on the device

- A service worker makes Matryo installable. It stores only the program files of the current version, which are the same for everyone, and the page for a missing connection.
- Browsers are told not to store pages, API responses, and attached files, so **Back** does not show a board after signing out.
- Images and site icons stay in the browser for up to a year, so that boards open quickly. Signing out deletes them, if Matryo is served over HTTPS and the browser supports it (`Clear-Site-Data`). They stay if a session ends in another way, for example after 30 days, and if somebody loses access to a board.

To be sure on a shared computer, sign out or use a private window.

### Sharing from other apps

When you share something with the installed app, your browser keeps the title and the text until you save. Only a web address goes to your Matryo server right away, to check whether you have saved it already. Matryo does not contact the website before you save or ask for a preview.

If the service worker is not active, or if you use the address with `?url=` yourself, for example in an iPhone shortcut, the shared text is part of the address. It can then end up in the access logs of the server or a reverse proxy.

## Search engines

Matryo asks search engines not to list any of its pages, including the sign-in page and invite and reset links (`X-Robots-Tag: noindex, nofollow`). This does not hide a public instance from people or scanners that look for it. If it does not need to be public, put it behind a VPN or access control in your reverse proxy. Do not block crawlers with a `robots.txt`, because they would then never see the header.

## Import from Trello

The [direct import](apps-and-import.md#from-trello-or-your-browser) needs a token, which Trello creates for you. Matryo asks for one that can read all boards of your Trello account, cannot change anything, and expires after one day. A token that you create in another way can be valid for longer. To end a token earlier, remove the application in the settings of your Trello account.

- The token stays in the memory of the page until you leave or reload it, so that you can import several boards. Matryo sends it to your server with each request, never as part of an address, and the server passes it on to `api.trello.com` only. It is neither stored nor written to the log.
- Trello sees the IP address of your server, which boards and files it reads, and when. Without the direct import, Matryo never contacts Trello.
- Matryo also sends an API key, which tells Trello which installation a request comes from. An admin of your server [creates it at Trello](administration.md#direct-import-from-trello). It is not a secret, and gives access to nothing without a token.

## Push messages

Push messages only reach a phone or computer through the service of the browser's vendor, for example Google for Chrome, Mozilla for Firefox, Microsoft for Edge, and Apple for Safari. Matryo contacts these services only for devices on which somebody has turned messages on.

- The content is encrypted for the device (RFC 8291). The service cannot read titles, names, or addresses of entries.
- The service sees the IP address of your server, its public address (`ORIGIN`), which device gets a message, when, and about how long it is.
- Messages show titles of entries on the device, possibly on the lock screen. The settings of the device decide about that.
- Matryo refuses addresses of push services in private networks, and never writes the full address of a device to the log.
- A device gets no more messages after it was removed, or after its session has ended by signing out, a new password, or disabling the account.

Matryo creates the key it identifies itself with when it is first needed, and keeps it in the database. Exports do not contain it, but backups do, together with the addresses of the devices. Whoever has a backup could send messages to these devices, which is one more reason to keep it safe.

## Images

Images in texts and preview images of links are converted to WebP before they are stored. This removes all data about the camera, the place, and the program that a file can contain. They are at most 2560 pixels wide and high. [Attached files](#attached-files) are never changed, so images among them keep such data.

The server only opens PNG, JPEG, WebP, GIF, and AVIF, whatever the name of a file says. It refuses damaged images and those with more than 65 million pixels. A few images are stored as they are, together with their data:

- animated PNG files, and animations with more than 300 million pixels in all frames together
- all images, if [sharp](installation.md#images) does not work on the server

Images from before version 2.14.0 and from imported files are converted in the background, once a day and after a start of the server. Ones that cannot be read stay as they are. The others are replaced, so make a backup first if you need the originals. Older backups and exports still contain the originals, and browsers can have them in their memory for up to a year.

Cards show even smaller versions, which have the same access rules as their image.

## Requests to other sites

Matryo downloads titles, preview images, and site icons from the pages you save. This built-in fetcher blocks private and reserved IPv4 and IPv6 addresses, checks every redirect, connects only to the address it has checked, and limits the size of pages and images.

Site icons of bookmarks in a private network are therefore loaded by your browser directly. Bookmarked addresses are never sent to a third-party icon service.
