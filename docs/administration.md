# Administration

The commands on this page use a container named `matryo` with the volume `matryo_data`, as in the [installation guide](installation.md). Without Docker, run the scripts in the project folder.

## Accounts

The first account is an admin. Under **Settings → Users**, admins can invite people, change roles, create password reset links, and disable or delete accounts. At least one active admin always remains.

Matryo does not send email. Invite and reset links are shown once, and you pass them on yourself. Each link works a single time. Invites expire after 7 days and reset links after 24 hours. A new reset link replaces the earlier one.

### When no admin can sign in

Create a reset link on the server:

```bash
docker exec matryo node scripts/reset-password.mjs <username>
pnpm reset-password <username>   # without Docker
```

## Backups

A backup is a folder with a consistent copy of the database and `uploads/`, which holds images and attached files. It contains the data of all accounts, so keep it as safe as the server itself. Site icons (`site-icons/`) and small versions of images (`thumbnails/`) are not included, because Matryo downloads or creates them again when they are needed.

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

Users can export their own boards as a ZIP file under **Settings → Data & backup**. See [Export and import](user-guide.md#export-and-import) for what that covers.

### Restore

Restoring replaces the current data. Everything that was added or changed since the backup is lost.

```bash
docker stop matryo
docker run --rm -v matryo_data:/app/data ghcr.io/drubb/matryo:latest sh -c '
  cd /app/data &&
  rm -f matryo.db-wal matryo.db-shm &&
  cp backups/<backup-folder>/matryo.db matryo.db &&
  cp -r backups/<backup-folder>/uploads .'
docker start matryo
```

If your backups are in another folder of the host (`BACKUP_DIR`), mount it and use its path in both `cp` commands:

```bash
docker stop matryo
docker run --rm -v matryo_data:/app/data -v /mnt/other-disk/matryo:/backups ghcr.io/drubb/matryo:latest sh -c '
  cd /app/data &&
  rm -f matryo.db-wal matryo.db-shm &&
  cp /backups/<backup-folder>/matryo.db matryo.db &&
  cp -r /backups/<backup-folder>/uploads .'
docker start matryo
```

Without Docker, stop Matryo, delete `matryo.db-wal` and `matryo.db-shm`, copy `matryo.db` and `uploads/` from the backup into the data folder, and start it again.

## Upgrading

The version you are running is shown in the settings, below the list of sections. The GitHub icon next to it opens the list of releases.

Create a backup and read the [release notes](https://github.com/drubb/matryo/releases), then replace the container. The data stays in the volume.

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

### Notes for 2.9.0 (schema version 15)

- Everyone has an inbox now, which starts empty. It fills with what other people do from the upgrade on.
- Reminders for due dates are on for everyone. They start on the day after somebody has opened Matryo for the first time since the upgrade, because the server learns the time zone from the browser. Entries that were due earlier cause none.
- Push messages are off until somebody turns them on for a device. They need HTTPS, a correct `ORIGIN`, and outgoing HTTPS connections from the server to the push services of the browsers. See [Push messages](security.md#push-messages) for what these services learn.

### Notes for 2.8.0 (schema version 14)

- Cards and links can now have attached files. They are stored in `uploads/files/`, so your backups contain them without a change. Expect `uploads/` to grow, or change the [size limit](installation.md#environment-variables) with `MATRYO_MAX_ATTACHMENT_MB`. The value `0` turns attaching files off.
- A reverse proxy can have a limit of its own for requests, such as `client_max_body_size` in nginx with a default of 1 MB. Set it to at least the size limit for files.
- Exports are ZIP files now. One with many attached files can be larger than `BODY_SIZE_LIMIT`, which then has to be raised for the import.

### Notes for 2.7.0 (schema version 11)

- Matryo now keeps [earlier versions](user-guide.md#earlier-versions) of texts, starting with the first change after the upgrade. Images that only occur in an earlier version stay in the uploads folder.

### Notes for 2.6.0 (schema version 10)

- The first start rebuilds the search index, because it now contains comments as well. With many entries, this can take a few seconds.
- Existing API tokens keep working.

### Notes for 2.5.0 (schema version 8)

- Each user can now have [several API tokens](security.md#api-tokens). The token from before keeps working and appears in the list as "Browser extension". It can do the same as before, so the extension needs no change.
- `/api/auth/token` was replaced by `/api/auth/tokens`. Both need a browser session.

### Notes for 2.0.0 (schema version 7)

- Everything stays with your account, which becomes an admin. Sign-ins, API token, and links to boards keep working. Nothing is shared until you share it.
- Imports no longer overwrite IDs that other accounts use, and replace IDs that Matryo did not create itself.
- Update the browser extension as well, so that it shows boards other people share with you.

### Notes for schema version 3

- API tokens are now limited to what the browser extension needs. Scripts that used a token for other endpoints, such as `/api/export`, get `403` and need a session cookie.
- Preview images of links are now stored in `uploads/`, so opening a board no longer contacts other sites for them. After each start, Matryo downloads missing images in the background, which causes outgoing requests to the sites you have bookmarked. If a download fails, the original address is kept.
