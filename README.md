# Diagram Desk

An open-source editor for [PlantUML](https://plantuml.com) diagrams, where the code and the drawing stay connected.

![A sequence diagram open in Diagram Desk, with one message selected in red and its tools above it](docs/editor.png)

**[Open Diagram Desk](https://teshan200.github.io/diagramdesk/)**

Everything is drawn in your browser. No account is needed. A diagram goes to a server only if you save it to an account.

## What works today

- The sheet redraws as you type.
- Point at a shape to see its line of code. Click it to go there. The line you are on is marked in red on the drawing.
- Double-click a name or an arrow to change its words. A rename updates every line that uses the name.
- Drag the arrow handle beside a shape to another shape to connect them.
- Click a shape or an arrow to colour it, add a note or delete it. Deleting a shape takes its arrows and notes along, and one undo brings them back.
- In sequence diagrams, drag messages up and down and participants left and right.
- `Ctrl+K` finds any action by name, such as "export png" or "new class".
- With the sheet focused, Enter opens the tools for the current line, F2 renames and Delete removes. No mouse needed. In the code, Tab indents; press Esc and then Tab to move on.
- Pages, menus and dialogs are checked against the WCAG 2.2 AA rules that a program can test, in light and dark.
- When the code breaks, the last good drawing stays up and the broken line is named.
- Suggestions as you type: words that fit the kind of diagram, your own shape names, arrows, colours and themes. `Ctrl+Space` opens them any time.
- Insert buttons that match the kind of diagram you are drawing.
- Starters for sequence, class, state, activity, component, use case, ER, C4, Azure and mind map diagrams.
- ER diagrams in two styles: tables joined by crow's foot lines, and the textbook style of Peter Chen with boxes, diamonds and ovals. In the second, click a shape to add an attribute, or to make it a key, weak, derived or multivalued.
- C4 diagrams draw with the C4-PlantUML library, which is included. Their shapes can be clicked, renamed, connected and deleted like any other. AWS and other PlantUML libraries do not load yet.
- 264 Azure icons, from Azure-PlantUML. Find one with `Ctrl+K` or by typing its name. The `!include` line it needs is added for you.
- Export to SVG, PNG, `.puml` and PlantUML links.
- Open a PlantUML link from plantuml.com, Kroki or your own server. The diagram is read from the link itself, so no site is contacted. The landing page also takes pasted code.
- Sign in by email or GitHub to save diagrams to your account. Search, sort and copy them there, or download them all in one file.
- Change your email address or password, and sign out your other devices. New passwords that are known from leaks are refused. To check that, the server sends 5 of the 40 characters of the scrambled password to Have I Been Pwned, never the password itself.
- Share a saved sheet. Anyone can open a view link, and signed-in people can edit with an edit link. Changes appear live, and edits to the same line are shown side by side so nothing is lost.
- Go back to an earlier version of a saved diagram, and see what changed in red.
- Connect Claude or ChatGPT to your account. They can draw diagrams and change them while you watch.
- Report a shared diagram. Whoever runs the site gets an admin page to read reports, take diagrams down and block accounts. Opening it takes a code from an authenticator app as well as signing in.

Accounts, sharing and the connector need the server, so the GitHub Pages copy leaves them out.

PlantUML decides where shapes go, so a shape cannot be dragged to an exact spot.
Shape links need position data from PlantUML, which it does not provide for activity diagrams and mind maps.

## Run it

You need [Node.js](https://nodejs.org) 24 or newer.

```sh
npm install
npm run dev
```

Then open http://localhost:5173. The editor is at http://localhost:5173/edit/.

`npm run samples` redraws the pictures on the landing page after a change to the starters, `scripts/kinds.ts` or `scripts/asked.ts`. Maintainers put the site online with `npm run publish-site`.

## How it is put together

| Folder | Contents |
|---|---|
| `apps/web` | The landing page and the editor |
| `apps/server` | Accounts, saved sheets, live updates and the connector |
| `packages/puml` | Understanding PlantUML code, with no browser or server parts |
| `packages/render` | Runs the PlantUML engine in a browser worker or a Node worker |

[docs/engine.md](docs/engine.md) explains how the engine is hosted and what its drawings tell us.
[docs/sharing.md](docs/sharing.md) explains accounts, sharing and how to run your own copy.
[docs/connector.md](docs/connector.md) explains the Claude and ChatGPT connector.

## Licence

[MIT](LICENSE). See [third-party notices](THIRD_PARTY_NOTICES.md). Not affiliated with PlantUML, Anthropic or OpenAI.
