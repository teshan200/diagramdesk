# Working with the PlantUML engine

`@plantuml/core` is PlantUML compiled to JavaScript. It expects a web page, but uses very little of one.
`packages/render/src/mini-dom.ts` supplies just that part, so the same engine runs in two places:

- **Browser:** in a Web Worker, so typing stays smooth and a stuck drawing can be stopped.
- **Node:** in a worker thread, with a limit on processor time, a memory limit and a 100 KB input limit. The connector draws two diagrams at once and lets accounts take turns. After a diagram that had to be stopped, its account waits 10 seconds, and longer each time. Script loading and `fetch` are refused.

`viz-global.js` must load before `document` is defined. If a `document` exists, it looks for its own script tag and fails.

## Links between a shape and its code

The engine marks shapes with `data-source-line`, counted from 0 where line 0 is `@startuml`.

| Diagram | Marked |
|---|---|
| Sequence, class, state, component, use case, ER with crow's feet | Yes |
| ER in the style of Chen | Only the lines |
| Activity, mind map | No |

- Comments, `!if` blocks and variables do not shift the numbers.
- Shapes made in a `!while` loop or by a procedure point to the line that produced them, so several can share a line.
- A sequence message is drawn as two groups with the same `id`.
- A name first used in an arrow points to that arrow's line.
- Chen diagrams are drawn in the order of the code. `linkChen` in `packages/puml/src/chen.ts` uses that to give boxes, diamonds and ovals their names and lines. It first checks that their number and words match, and otherwise leaves the drawing as it is.
- While the code has an error, the old drawing's numbers no longer match, so the editor unlinks the two.

## Errors

Mistakes arrive as an ordinary SVG with the text `[From textarea (line N) ]`, counted from 1. See `packages/puml/src/problem.ts`.

## Libraries

C4-PlantUML and Azure-PlantUML are shipped (`packages/render/vendor`). The engine asks for one through `PLANTUML_STDLIB_LOADER` the first time a diagram includes it. Their GitHub addresses are read as the shipped copies. All other libraries, files and addresses are refused.

Shapes made by a library carry line numbers of the library's files. `linkShapes` in `packages/puml/src/library-lines.ts` swaps these for lines of the sheet, by the name of a part and by the two ends of an arrow. Where that is not certain, as in a loop or a condition, the number is taken away and the shape cannot be clicked.

Icons arrive as pixels. `mini-dom.ts` packs them as PNG, because a worker has no canvas that does so at once.
