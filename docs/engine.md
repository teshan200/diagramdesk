# Working with the PlantUML engine

`@plantuml/core` is PlantUML compiled to JavaScript. It expects a web page, but uses very little of one.
`packages/render/src/mini-dom.ts` supplies just that part, so the same engine runs in two places:

- **Browser:** in a Web Worker, so typing stays smooth and a stuck drawing can be stopped.
- **Node:** in a worker thread, with a time limit and a 100 KB input limit. Script loading and `fetch` are refused.

`viz-global.js` must load before `document` is defined. If a `document` exists, it looks for its own script tag and fails.

## Links between a shape and its code

The engine marks shapes with `data-source-line`, counted from 0 where line 0 is `@startuml`.

| Diagram | Marked |
|---|---|
| Sequence, class, state, component, use case, entity relation | Yes |
| Activity, mind map | No |

- Comments, `!if` blocks and variables do not shift the numbers.
- Shapes made in a `!while` loop or by a procedure point to the line that produced them, so several can share a line.
- A sequence message is drawn as two groups with the same `id`.
- A name first used in an arrow points to that arrow's line.
- While the code has an error, the old drawing's numbers no longer match, so the editor unlinks the two.

## Errors

Mistakes arrive as an ordinary SVG with the text `[From textarea (line N) ]`, counted from 1. See `packages/puml/src/problem.ts`.
