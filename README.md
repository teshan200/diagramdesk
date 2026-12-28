# Diagram Desk

An open-source editor for [PlantUML](https://plantuml.com) diagrams, where the code and the drawing stay connected.

![A sequence diagram open in Diagram Desk, with one message selected in red](docs/editor.png)

**[Open Diagram Desk](https://teshan200.github.io/diagramdesk/)**

Everything is drawn in your browser. Your diagrams are not sent anywhere.

## What works today

- The sheet redraws as you type.
- Point at a shape to see its line of code. Click it to go there. The line you are on is marked in red on the drawing.
- When the code breaks, the last good drawing stays up and the broken line is named.
- Insert buttons that match the kind of diagram you are drawing.
- Starters for sequence, class, state, activity, component, use case, entity relation and mind map diagrams.
- Export to SVG, PNG and `.puml`.

Shape links need position data from PlantUML, which it does not provide for activity diagrams and mind maps.
Icon libraries such as C4 are not bundled yet, so `!include <C4/...>` fails.

## Planned

1. Editing on the drawing itself: rename, connect and reorder.
2. Sharing a sheet by link, with live updates.
3. A connector so Claude and ChatGPT can draw and edit sheets with you.

## Run it

You need [Node.js](https://nodejs.org) 24 or newer.

```sh
npm install
npm run dev
```

Then open http://localhost:5173. The editor is at http://localhost:5173/edit/.

`npm run samples` redraws the landing page samples after a change to the starters. Maintainers put the site online with `npm run publish-site`.

## How it is put together

| Folder | Contents |
|---|---|
| `apps/web` | The landing page and the editor |
| `packages/puml` | Understanding PlantUML code, with no browser or server parts |
| `packages/render` | Runs the PlantUML engine in a browser worker or a Node worker |

[docs/engine.md](docs/engine.md) explains how the engine is hosted and what its drawings tell us.

## Licence

[MIT](LICENSE). See [third-party notices](THIRD_PARTY_NOTICES.md). Not affiliated with PlantUML.
