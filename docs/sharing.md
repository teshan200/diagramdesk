# Accounts and sharing

Drawing and exporting need no account and no server. Saving to an account and sharing do. The server is one Node.js process with one SQLite file.

## Who can do what

| | No account | Signed in |
|---|---|---|
| Draw, open files, export | Yes | Yes |
| View a sheet whose view link is on | Yes | Yes |
| Save sheets and share them | No | Yes |
| Edit someone else's sheet | No | With its edit link |

New sheets are private. The owner can turn two links on and off:

- `/s/<id>` lets anyone view.
- `/s/<id>#<key>` lets a signed-in person edit. Browsers do not send the part after `#` when they load a page. After someone joins, their account holds the access and the key leaves the address bar.

Replacing or turning off the edit link removes everyone who joined with it. The database stores edit keys as they are, so that owners can copy the link again. Protect the database file and its backups.

## Signing in

People sign in with an email address and password, or with GitHub. [Better Auth](https://better-auth.com) handles passwords and sessions.

- An email address must be confirmed before it can be used.
- Known temporary email services are refused. New ones appear all the time, so no list catches every one. Add more with `BLOCKED_EMAIL_DOMAINS`.
- Answers, and the time they take, are the same whether or not an address has an account.
- After 10 wrong passwords for one account, whichever addresses they come from, further tries from unknown browsers are refused for up to 15 minutes. Browsers that have been in the account before are counted by themselves, so strangers cannot lock the owner out. Choosing a new password by mail also works at any time.
- New passwords are looked up in [Have I Been Pwned](https://haveibeenpwned.com/Passwords) and refused when they are known from a leak. Only the first 5 of the 40 characters of the password's SHA-1 hash are sent. If there is no answer within 2 seconds, the password is accepted. `CHECK_LEAKED_PASSWORDS=off` turns this off.
- Changing a forgotten password signs out every device and disconnects every app.

Under My diagrams, people can change these things themselves:

- **Password.** Needs the current one, and signs out other devices. Connected apps stay connected. A message goes to the account's address. Accounts that only use GitHub can ask for a link by mail to add a password.
- **Email address.** Needs the password, or a GitHub sign-in within the last hour. It changes once the link sent to the new address is opened in a browser that is signed in to the account, so nobody can give their account the address of someone else. The old address gets a warning right away. An address in `ADMIN_EMAILS` cannot be changed until it is taken out of there.
- **Other devices.** One button signs them all out.
- **A copy of everything.** All sheets the account owns, as `.puml` files in one `.zip`, up to 10 times an hour.
- **Deleting the account.** Needs the password, or a GitHub sign-in within the last hour. It deletes the sheets it owns and disconnects its apps.

## Live updates

The server accepts a change only on top of the newest revision. A browser that is behind gets the newest sheet back, merges the two and tries again. Merging works line by line:

- Edits to different lines are combined.
- Lines added at the same spot are all kept.
- Different edits to the same line are shown side by side, and the person picks one.
- If two people rename the sheet at once, the last name wins.

## History

The server keeps earlier versions of every saved sheet. Anyone who can edit a sheet can compare a version with the sheet as it is, and bring it back. Restoring adds a new version, so nothing is lost.

- One stretch of typing by one person is one version, for up to ten minutes. A pause of five minutes ends it.
- Each change by Claude or ChatGPT is its own version. So is a restore, and a change that removes much of the code.
- A sheet keeps up to 100 versions or 1 MB of code. Past that, versions made close together in time go first.
- People with only a view link cannot see the history. People who join with the edit link can, including versions from before they joined. To share a sheet without its past, copy the code into a new one.
- Deleting a sheet deletes its history.

## Limits

- A sheet can hold 100 KB of code. An account can hold 500 sheets, and 50 MB with their history.
- Changes by invited people count towards the owner of the sheet.
- In a full account nothing that takes more room is saved. Everything can still be opened and deleted.
- Nobody can save while the server's disk has less than 500 MB free.

## Running it

Copy `.env.example` to `.env` and fill it in. Sign-in by email needs a mail account to send from, and sign-in with GitHub needs an OAuth app. Each one is offered only when it is set up. The server checks its settings when it starts, and says what to change if one is wrong.

```sh
npm run build
npm start
```

| Setting | Default | Meaning |
|---|---|---|
| `PUBLIC_URL` | `http://localhost:8080` | The address people type. It must start with `https://`, except on your own computer |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | none | Turns on GitHub sign-in |
| `SMTP_URL`, `MAIL_FROM` | none | Turns on email sign-in |
| `BLOCKED_EMAIL_DOMAINS` | none | More email domains to refuse |
| `CHECK_LEAKED_PASSWORDS` | `on` | Looks up new passwords in Have I Been Pwned. `off` accepts leaked ones, and asks nobody |
| `AUTH_SECRET` | made on first start | Signs sessions. Kept in `auth-secret` beside the database unless you set it. At least 32 characters |
| `PORT` | `8080` | Port to listen on |
| `HOST` | `127.0.0.1` | Set to `0.0.0.0` to accept other computers |
| `DATABASE` | `data/sheets.db` | Where accounts and sheets are kept |
| `ACCOUNT_MB` | `50` | Room for one account's sheets with their history, in megabytes |
| `OPERATOR`, `CONTACT` | none | Who runs this copy and an address to write to. Shown to everyone on the privacy page |
| `ADMIN_EMAILS` | none | Addresses of the accounts that may open `/admin/`, with commas between them. Without it there is no admin page |
| `MESSAGES_TO` | none | Where the contact form sends messages. Never shown. The form needs `SMTP_URL` too, and is left out without them |
| `BACKUP_DIR` | `backups` beside the database | Where backups go. Relative paths start at the project folder |
| `BACKUP_DAYS` | `14` | How long backups are kept. `0` turns them off |
| `HTTPS_DAYS` | `1` | After a visit, browsers refuse to open the site without HTTPS for this many days. Set it to `365` once HTTPS has worked for a few weeks. `0` turns it off |
| `TRUST_PROXY` | `0` | How many proxies visitors pass before they reach the server, such as `1` for Caddy, or `2` for Cloudflare and then Caddy |

Put it behind a proxy with HTTPS before other people use it, and make sure nobody can reach the server or an inner proxy directly. Limits count visitors by the address the proxies report in `X-Forwarded-For`, so with a wrong `TRUST_PROXY` all visitors share one limit, or can get around it. The server warns when the number does not seem to fit.

`npm run build` makes compressed copies of large files, and the server sends those, so the proxy does not need to compress anything. If yours does, leave out `text/event-stream`, or live updates may arrive late.

The server prints one line per request with the time, the kind of address, the result and how long it took. Addresses of visitors, emails, diagram ids and keys are left out. For monitoring, ask `/api/health`: it answers 200 when the server can read its database, and 503 when it cannot. Requests to it are only logged when they fail.

Run only one process per database, since live updates are passed on in memory. Keep the `auth-secret` file beside the database private, and back it up with the database.

## Reports and blocking

Anyone who can open a shared diagram can report it. Set `ADMIN_EMAILS` to your own address, restart the server, and sign in with that address. My diagrams then has an Admin link to `/admin/`, where you can:

- read reports, and close them, take the diagram down, delete it or block its owner
- search shared diagrams and accounts. A private diagram is only found by its whole link
- see what was done, by whom and why

The first visit asks you to set up an authenticator app, within an hour of signing in, and shows eight recovery codes. Save them. After that the page opens with a code from the app, for 12 hours in that browser. A stolen password, mailbox or GitHub account alone does not open it. Set up the app right after your first sign-in, because until then the account alone is enough.

If you lose both the app and the recovery codes, run this on the server and set up a new app:

```sh
npm run moderate -- reset-code you@example.com
```

The keys are stored encrypted with `auth-secret`. If that file is lost or replaced, every admin needs the command above.

Only confirmed accounts with a listed address get in. Others get the same answer as for an address that does not exist. Admin accounts cannot be blocked or deleted there.

Reports are kept until you handle them, for 90 days at most. With `MESSAGES_TO` and `SMTP_URL` set, they also arrive as mail.

The same can be done with commands on the server, which also work when you cannot sign in. They work while the server is running. Either way, people who have the diagram open lose it within a second:

```sh
npm run moderate                                  # list all commands
npm run moderate -- find <link>                   # who owns it, and how it is shared
npm run moderate -- hide <link> "why"             # its owner keeps it, but cannot share it
npm run moderate -- block someone@example.com "why"
npm run moderate -- log                           # what was done, when and why
```

`allow` undoes `hide`, and `unblock` undoes `block`. `delete` for a diagram and `remove` for an account cannot be undone, so they ask for the word `yes`. A blocked account is signed out, its apps are disconnected, and nobody can open what it shared. Every use is noted, also when you only look something up. Notes are deleted after a year.

What someone already has open stays on their screen until they close or reload it, and copies they made are theirs. A blocked person can sign up again with another address.

`/terms/` says what is not allowed. It is a starting point and not legal advice. Have someone who knows the law where you are read it before you open your copy to the public.

## Backups

The server copies its database once a day, while people keep working, and checks each copy. Set `BACKUP_DIR` to another disk, or copy the folder to another computer, because a backup on the same disk is lost with it. Backups hold everything the database does, along with `auth-secret`, so keep them private.

```sh
npm run backup                              # make one now
npm run restore                             # list them
npm run restore -- sheets-2026-12-28.db     # put one back
```

Stop the server before restoring. The database being replaced is kept among the backups. Restoring also brings back accounts and diagrams that were deleted since, and access that was taken away, so repeat those if their owners asked for them. Diagrams taken down and accounts blocked since then are shared again too, so repeat those as well.

## Privacy page

`/privacy/` says what the server keeps. It follows your settings for sign-in and backups. Set `OPERATOR` and `CONTACT` before other people use the site, and check that the page fits your hosting and the law where you are. If you change what is stored, change the page too.

The server does not store IP addresses, browser names, or GitHub names, pictures and access tokens. Sign-ups that are not confirmed within a week are deleted.

`npm run dev` makes no backups. It sends no mail either. Its messages wait at http://localhost:5173/api/outbox.
