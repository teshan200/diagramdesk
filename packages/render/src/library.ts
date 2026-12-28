/** The engine asks for a library by the name of its bundle, the first time a diagram includes it. */
export interface Library {
  info: object;
  files: Record<string, string[]>;
  json?: object;
}

/** The libraries that are shipped. The rest are refused, like any other script. */
export type Shipped = "c4" | "azure";

export function offerLibraries(scope: Record<string, unknown>, read: Record<Shipped, () => Promise<Library>>) {
  scope.PLANTUML_STDLIB_LOADER = (bundle: string, ok: () => void, fail: (message: string) => void) => {
    const name = bundle.replace(/\.min\.js$/, "");
    if (!Object.hasOwn(read, name)) return false;
    const add = (table: string, value: unknown) => {
      scope[table] = { ...(scope[table] as object | undefined), [name]: value };
    };
    read[name as Shipped]().then(
      ({ info, files, json = {} }) => {
        add("PLANTUML_STDLIB", files);
        add("PLANTUML_STDLIB_JSON", json);
        add("PLANTUML_STDLIB_INFO", info);
        ok();
      },
      (error) => fail(String(error)),
    );
    return true;
  };
}
