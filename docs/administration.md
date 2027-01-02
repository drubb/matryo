# Administration

The commands on this page use a container named `matryo` with the volume `matryo_data`, as in the [installation guide](installation.md). Without Docker, run the scripts in the project folder.

## Accounts

The first account is an admin. Under **Settings → Users**, admins can invite people, change roles, create password reset links, and disable or delete accounts. The first admin is an exception: nobody can change the role of this account, disable it, or delete it, and a password reset link for it can only be created [on the server](#when-no-admin-can-sign-in). In installations from before this rule, it is the oldest active admin account.

Matryo does not send email. Invite and reset links are shown once, and you pass them on yourself. Each link works a single time. Invites expire after 7 days and reset links after 24 hours. A new reset link replaces the earlier one.

### When no admin can sign in

Create a reset link on the server. This is also the only way for the first admin:

```bash
docker exec matryo node scripts/reset-password.mjs <username>
pnpm reset-password <username>   # without Docker
```

## Backups

A backup is a folder with a consistent copy of the database and `uploads/`, which holds images and attached files. It contains the data of all accounts, so keep it as safe as the server itself. Site icons (`site-icons/`) and small versions of images (`thumbnails/`) are not included, because Matryo downloads or creates them again when they are needed.

**Settings → Backups** lists the backups on this server with their date, kind, and size. There, you can create one, [restore](#restore) one, or delete it. Only the first admin sees this page, since backups contain the boards of everyone. For the same reason, it has no download: copy backups on the server itself.

### Scheduled backups

Set `BACKUP_INTERVAL_HOURS`, and Matryo creates backups on its own while it is running:

```bash
-e BACKUP_INTERVAL_HOURS=24 \
-e BACKUP_KEEP=7 \
```

- The first backup is created right after the start, or within a minute on a new instance. After that, only the time since the last one counts, so restarts make no difference. You cannot choose a time of day. With an interval of 24 hours, backups run at about the time of the first one.
- They are stored as `matryo-scheduled-…` in `backups/` next to the database (`/app/data/backups` in Docker), or in the folder from `BACKUP_DIR`.
- After each new backup, the oldest scheduled ones beyond `BACKUP_KEEP` are deleted. Backups you made yourself always stay.
- Every backup contains all images and attached files, so plan for `BACKUP_KEEP` + 1 times the size of `uploads/` and the database.
- The server log shows the settings at the start, each backup, and each failure. After a failure, Matryo keeps the older backups and tries again an hour later.
- Both numbers have to be whole numbers without a unit. With a value such as `24h`, scheduled backups stay off, and the log says `Scheduled backups are OFF`. Check the log after changing the settings: `docker logs matryo`.

**By default, the backups are in the same volume as the data. If you lose the volume, you lose both.** Mount a folder from another disk, or copy the backups to another place regularly:

```bash
-v /mnt/other-disk/matryo:/backups \
-e BACKUP_DIR=/backups \
```

The container runs as the user with UID 1000, who needs write access to that folder.

### Manual backups

**Settings → Backups → Create backup now** saves a backup as `matryo-backup-…` in the same folder as the scheduled ones. You can leave the page in the meantime. Matryo never deletes these backups on its own.

On the server, a script does the same, for example for your own schedule:

```bash
docker exec matryo node scripts/backup.mjs /app/data/backups
pnpm backup [target-dir]         # without Docker, default: ./backups
```

Matryo can keep running in the meantime. Do not copy only `matryo.db` from a running server, since recent changes may still be in its `-wal` file.

In Docker, the backup is stored in the same volume as the data. Copy it to another place as well:

```bash
docker cp matryo:/app/data/backups ./matryo-backups
```

### Copies before risky changes

Even without scheduled backups, Matryo saves copies of the database: before a schema migration (`matryo.db.bak-v…` next to the database) and before an import (`backups/pre-import-….db`, the newest five are kept).

Users can export their own boards as a ZIP file under **Settings → Import & export**. See [Export and import](apps-and-import.md#export-and-import) for what that covers.

### Restore

Restoring replaces the current data of all accounts. Everything that was added or changed since the backup is lost.

Under **Settings → Backups**, the first admin can restore a backup while Matryo is running. This needs their password.

- Unless you turn it off, Matryo first saves the current data as `matryo-before-restore-…`. Restore that one to undo it all. It stays until you delete it.
- Matryo copies and checks the backup before it changes anything. If a step fails until then, everything stays as it was. Backups of earlier versions are updated on the way. Ones from a newer version are refused.
- People can go on working until the data is replaced, which can take several minutes with many files. Their changes are lost as well, but the backup of the current data contains them.
- Everyone has to sign in again and turn on push messages again. Only you stay signed in, and you keep your current password.
- You stay the first admin, even if the backup is from a time when your account had another role. Other accounts, passwords, API tokens, and public links are as they were when the backup was made. Check them if you have deleted an account, changed a password, or revoked a token since then. Open invites and links to reset a password stop working.

The page restores only complete backups with files from `BACKUP_DIR` and from `backups/` next to the database. To use one from another place, copy its folder there without changing its name. Your account has to be in the backup, so you can only restore one from another installation by hand. [Copies of only the database](#copies-before-risky-changes) are in the list too, but you can only restore them by hand.

If Matryo does not start anymore, or on a new server, restore a backup by hand:

```bash
docker stop matryo
docker run --rm -v matryo_data:/app/data ghcr.io/drubb/matryo:latest sh -c '
  cd /app/data &&
  backup="backups/<backup-folder>" &&
  test -f "$backup/matryo.db" &&
  rm -f matryo.db-wal matryo.db-shm &&
  cp "$backup/matryo.db" matryo.db &&
  cp -r "$backup/uploads" .'
docker start matryo
```

If your backups are in another folder of the host (`BACKUP_DIR`), add `-v /mnt/other-disk/matryo:/backups` to `docker run` and use `backup="/backups/<backup-folder>"`.

Without Docker, stop Matryo, delete `matryo.db-wal` and `matryo.db-shm`, copy `matryo.db` and `uploads/` from the backup into the data folder, and start it again.

## Starting from scratch

**Settings → Reset** empties the server. Only the first admin sees this page, and a reset needs their password.

A reset always deletes the boards of all accounts with everything in them: cards, comments, images, attached files, labels, templates, public links, and the trash. Everyone then starts with an empty Home. The account of the first admin always stays, with its password and settings.

Unless you turn it off, Matryo saves a [backup](#backups) first, as `matryo-before-reset-…` in the same folder as the other backups. If that fails, nothing is deleted. People can go on working until the backup is complete, and it contains their changes as well. The backup contains the data of all accounts, and Matryo never deletes it on its own, so delete it under **Settings → Backups** once nobody needs it anymore. To get everything back, [restore it](#restore).

With many files, or while a scheduled backup is running, a reset can take several minutes. Do not run `scripts/backup.mjs` at the same time: a backup that is not complete when the data is deleted fails with an error. If a proxy ends the request in the meantime, the page shows an error, but the reset goes on. Until it is done, Matryo refuses to start another one.

You decide whether to delete these as well:

- **All other accounts**, including open invites. Otherwise, all accounts stay.
- **API tokens and the API key for Trello**. The tokens of all accounts are deleted, which ends calendar feeds and the access of browser extensions and scripts. For [imports from Trello](#direct-import-from-trello), an admin has to add a key again.
- **All backups on this server**, in which case no new one is saved: scheduled and manual ones and those from before a reset or a restore in `backups/` next to the database and in `BACKUP_DIR`, and the copies from before imports and migrations. Backups in other places stay in any case.

Scheduled backups go on after a reset, so new ones gradually replace the old ones, as set with `BACKUP_KEEP`. Copy a backup to another place if you want to keep it.

## Direct import from Trello

People can [import boards directly from Trello](apps-and-import.md#from-trello-or-your-browser), including attached files, once an admin has added an API key. One key is enough for everyone on the server. Without one, only the import of JSON files is offered.

1. Open **Settings → Import & export → API key for Trello** and follow the link to Trello.
2. Create a Power-Up. It only registers your server at Trello, so you do not have to program or publish anything. People see its name when they allow access.
3. Open its tab **Trello Auth**, generate an API key, and save it in Matryo. Do not use the secret next to it, which Matryo does not need.

The key belongs to the Trello account that created it. If the Power-Up is deleted, the direct import stops working until you add a new key. Imported boards and files stay. The server has to reach `api.trello.com`.

Files larger than `MATRYO_MAX_ATTACHMENT_MB` stay links to Trello. The default of 25 MB is enough for boards of free Trello accounts, whose files can have up to 10 MB. Paid plans allow 250 MB, so set it to `250` to import all of their files, and keep an eye on the free space. If a reverse proxy stops requests after a short time, the page can report a large file as failed although the server still attaches it.

## Upgrading

The version you are running is shown in the settings, below the list of sections. The GitHub icon next to it opens the list of releases.

Create a backup and read the "Upgrading" section in the [release notes](https://github.com/drubb/matryo/releases) of every version since yours. If you come from 1.x, start with [2.0.0](https://github.com/drubb/matryo/releases/tag/v2.0.0). Then replace the container. The data stays in the volume.

```bash
docker pull ghcr.io/drubb/matryo:latest
docker stop matryo
docker rm matryo
# run the same "docker run" command as for the installation
```

Without Docker, get the new version, run `pnpm install && pnpm build`, and restart the server.

If the database needs a migration, it runs on the first start, after a copy has been saved next to the database (`matryo.db.bak-v…`). Older versions cannot open a migrated database. The release notes also say whether you need to [update the browser extension](../extension/README.md#update).

### Going back to an older version

Everything that was added or changed since the upgrade is lost.

1. Stop Matryo.
2. Move `matryo.db`, `matryo.db-wal`, and `matryo.db-shm` out of the data folder.
3. Copy the `matryo.db.bak-v…` file from the time of the upgrade to `matryo.db`.
4. Start the older version.
