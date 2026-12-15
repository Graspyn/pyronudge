# Troubleshooting

Every error in the app says what happened and what to do. This page has the longer answers.

![An error with a reference and Try again](images/error.png)

## "The app's server is not answering"

The browser cannot reach the app's server. The server is the terminal where you ran `npm run dev`.

- If that terminal is closed or shows an error, start it again: `npm run dev` in the app folder.
- If it is still running, wait a moment and press **Try again**: the server restarts by itself after some changes.

## "The server ran into an unexpected problem" with a reference

Something failed inside the server. Your saved work is safe: nothing half-done is kept. Press **Try again**. If it
happens again, look in the terminal running `npm run dev` for the line that starts with `[error <reference>]`, for
example `[error 3fa9c21b]`. That line and the ones under it say what failed; include them when you report a problem.

## "The live preview is not built on this machine yet"

The preview player is built by `npm run setup`. Run it in the app folder, then reload the page. It needs Godot 4.7
with its Web export templates; setup says what is missing and `npm run setup -- --install-templates` downloads the
templates. You can edit and save effects without the preview meanwhile.

"This player build is older than the engine" means the same: run `npm run setup` to rebuild it.

## "The app was updated while this page was open"

The app was updated while the page was open. **Reload** loads the new version. Save a version (`Ctrl+S`) before you
update the app, because unsaved changes in the studio are lost on a reload.

## "This screen stopped working"

A part of the page failed. Saved work is not affected. **Reload** continues; **Back to projects** leaves the screen. If
it happens again, **Copy details** and add them to your report.

## Generate or Apply does nothing

The AI is not set up. Either connect your own Claude or add an API key, see [Connect your Claude](connect-your-claude.md).
The welcome screen's **Your AI** step checks both (**Settings → Getting started → Show the welcome again**).

## Godot is not found

`npm run setup` looks for Godot 4.7 on the PATH and in the usual install folders. If yours is elsewhere, add its path
to `.env`:

    GODOT_PATH=/path/to/Godot_v4.7-stable

On a Mac this is the program inside the app, for example
`/Applications/Godot.app/Contents/MacOS/Godot`.

## Database upgrades and backups

When a new version of the app changes how data is stored, it upgrades the database on start. Before the first change,
it copies the whole database to `app/.data/backups/db-<date>-<time>-before-<step>`; the five newest copies are kept.
Each upgrade step is applied completely or not at all.

If an upgrade step fails, the app does not start and says which step failed and where the backup is. Your data is
unchanged, because the failed step was not kept. To report it, copy the message from the terminal.

To go back to the data from before an upgrade (for example after going back to an older version of the app):

1. Stop the app (`Ctrl+C` in the terminal running `npm run dev`).
2. Rename `app/.data/db` to `app/.data/db-broken` (keep it until you are sure).
3. Copy the backup folder to `app/.data/db`:

       cp -r app/.data/backups/db-20261202-101500-before-0017_example app/.data/db

4. Start the app again with the version of the app that matches the backup.

With a Postgres database (`DATABASE_URL` set), the backup is a `pg_dump` file in the same folder when `pg_dump` is
installed; restore it with `psql` into an empty database.

## Start over

Stop the app and rename or delete `app/.data`. The next start makes an empty database and shows the welcome again.
Effects you exported stay where you saved them.

## Reporting a problem

Open an issue on the project's GitHub page with what you did, what you expected, what happened, the error's reference
if there was one, and the matching lines from the terminal. The keys in `.env` are never printed in the terminal, but
look over what you paste anyway.
