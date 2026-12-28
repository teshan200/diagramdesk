# Contributing

Bug reports and pull requests are welcome. For a larger change, please open an issue first so we can agree on the approach.

```sh
npm install
npm run lint
npm run typecheck
npm test
npm run test:browser   # needs: npx playwright install chromium (not on Windows, where Edge is used)
```

## Two rules that shape the code

1. **The PlantUML text is the only source of truth.** Anything done on the drawing must become an edit to the text.
2. **Red means selected, changed or wrong.** Do not use it for decoration.

For a drawing that comes out wrong, include the PlantUML code. If [the PlantUML playground](https://plantuml.github.io/plantuml/js-plantuml/) draws it the same way, report it to PlantUML instead.
