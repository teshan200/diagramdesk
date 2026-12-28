/** The engine asks for a library by the name of its bundle, the first time a diagram includes it. */
export interface Library {
  info: object;
  files: Record<string, string[]>;
}

/** C4 is the one library that is shipped. The rest are refused, like any other script. */
export function offerLibraries(scope: Record<string, unknown>, readC4: () => Promise<Library>) {
  const add = (table: string, value: unknown) => {
    scope[table] = { ...(scope[table] as object | undefined), c4: value };
  };
  scope.PLANTUML_STDLIB_LOADER = (bundle: string, ok: () => void, fail: (message: string) => void) => {
    if (bundle !== "c4.min.js") return false;
    readC4().then(
      ({ info, files }) => {
        add("PLANTUML_STDLIB", files);
        add("PLANTUML_STDLIB_JSON", {});
        add("PLANTUML_STDLIB_INFO", info);
        ok();
      },
      (error) => fail(String(error)),
    );
    return true;
  };
}
