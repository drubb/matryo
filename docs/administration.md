# Administration

The commands on this page use a container named `matryo` with the volume `matryo_data`, as in the [installation guide](installation.md). Without Docker, run the scripts in the project folder.

## Accounts

The first account is an admin. Under **Users** in the sidebar, admins can invite people, change roles, create password reset links, and disable or delete accounts. At least one active admin always remains.

Matryo does not send email. Invite and reset links are shown once, and you pass them on yourself. Each link works a single time. Invites expire after 7 days and reset links after 24 hours. A new reset link replaces the earlier one.

### When no admin can sign in

Create a reset link on the server:

```bash
docker exec matryo node scripts/reset-password.mjs <username>
pnpm reset-password <username>   # without Docker
```

## Backups

```bash
docker exec matryo node scripts/backup.mjs /app/data/backups
pnpm backup [target-dir]         # without Docker, default: ./backups
```

This creates a folder with a consistent copy of the database and `uploads/` while Matryo keeps running. It contains the data of all accounts. Site icons (`site-icons/`) are not included, because Matryo downloads them again when they are needed. Do not copy only `matryo.db` from a running server, since recent changes may still be in its `-wal` file.

In Docker, the backup is stored in the same volume as the data. Copy it to another place as well:

```bash
docker cp matryo:/app/data/backups ./matryo-backups
```

Matryo also saves copies of the database on its own: before a schema migration (`matryo.db.bak-v…` next to the database) and before a JSON import (`backups/pre-import-….db`, the newest five are kept).

Users can export their own boards as JSON under **Settings → Data & Backup**. See [Export and import](user-guide.md#export-and-import) for what that covers.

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

Without Docker, stop Matryo, delete `matryo.db-wal` and `matryo.db-shm`, copy `matryo.db` and `uploads/` from the backup into the data folder, and start it again.

## Upgrading

The version you are running is shown at the bottom of the settings.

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

### Notes for 2.0.0 (schema version 7)

- Everything stays with your account, which becomes an admin. Sign-ins, API token, and links to boards keep working. Nothing is shared until you share it.
- Imports no longer overwrite IDs that other accounts use, and replace IDs that Matryo did not create itself.
- Update the browser extension as well, so that it shows boards other people share with you.

### Notes for schema version 3

- API tokens are now limited to what the browser extension needs. Scripts that used a token for other endpoints, such as `/api/export`, get `403` and need a session cookie.
- Preview images of links are now stored in `uploads/`, so opening a board no longer contacts other sites for them. After each start, Matryo downloads missing images in the background, which causes outgoing requests to the sites you have bookmarked. If a download fails, the original address is kept.
