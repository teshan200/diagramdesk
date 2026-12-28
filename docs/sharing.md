# Sharing

A shared sheet lives on the server that served the page. The server is one Node.js process with one SQLite file.

## Links

- `/s/<id>` opens a sheet to view.
- `/s/<id>#<key>` opens the same sheet to edit. Browsers do not send the part after `#` when they load a page. The editor sends the key only in the `Authorization` header of its own requests.

Keys are random 128-bit values, and the server stores only their SHA-256 hash. A lost key cannot be recovered. Anyone with the edit link can replace it or delete the sheet.

## Live updates

The server accepts a change only on top of the newest revision. A browser that is behind gets the newest sheet back, merges the two and tries again. Merging works line by line:

- Edits to different lines are combined.
- Lines added at the same spot are all kept.
- Different edits to the same line are shown side by side, and the person picks one.
- If two people rename the sheet at once, the last name wins.

## Running it

```sh
npm run build
npm start
```

| Setting | Default | Meaning |
|---|---|---|
| `PORT` | `8080` | Port to listen on |
| `HOST` | `127.0.0.1` | Set to `0.0.0.0` to accept other computers |
| `DATABASE` | `data/sheets.db` | Where sheets are kept |
| `TRUST_PROXY` | off | Set to `1` only behind a proxy that sets `X-Forwarded-For` |

Put it behind HTTPS before other people use it, because edit links are secrets. Run only one process per database, since live updates are passed on in memory.

Requests are limited per address. Addresses are kept in memory for counting, and are not written to the database. Sheets that nobody opens for 12 months are deleted.
