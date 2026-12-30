const PAGES = /^\/(?:(?:edit|about|account|admin|allow|connect|privacy|terms)\/)?$/;

/**
 * What kind of address was asked for. Ids, tokens and anything a stranger made up
 * stay out, so a log says nothing about who did what with which diagram.
 */
export function kindOf(path: string): string {
  if (PAGES.test(path) || path === "/mcp") return path;
  if (/^\/s\/[^/]+$/.test(path)) return "/s/:id";
  if (/^\/(?:assets|fonts)\//.test(path)) return `/${path.split("/")[1]}/:file`;
  const sheet = /^\/api\/sheets\/[^/]+(?:\/(links|events|join|leave|versions)(?:\/\d+(\/restore)?)?)?$/.exec(path);
  if (sheet) return `/api/sheets/:id${sheet[1] ? `/${sheet[1]}` : ""}${/\d(?:\/restore)?$/.test(path) && sheet[1] === "versions" ? "/:number" : ""}${sheet[2] ?? ""}`;
  if (/^\/api\/(?:sheets|account|download|apps|apps\/disconnect|messages|about|options|health|admin|admin\/(?:setup|enter|leave|search|act))$/.test(path)) return path;
  if (/^\/api\/auth\/reset-password\/./.test(path)) return "/api/auth/reset-password/:token";
  const auth = /^\/api\/auth\/(?:(?:sign-in|sign-up)\/(?:email|social)|callback\/github|oauth2\/(?:authorize|consent|continue|token|revoke)|sign-out|get-session|verify-email|request-password-reset|reset-password|change-password|change-email|revoke-other-sessions|delete-user|jwks)$/;
  if (auth.test(path)) return path;
  const wellKnown = /^\/\.well-known\/(?:oauth-protected-resource|oauth-authorization-server|openid-configuration)/.exec(path);
  return wellKnown?.[0] ?? "(other)";
}

/** One line for a request. The time is how long the answer took to start. */
export function requestLine(at: Date, method: string, path: string, status: number, took: number): string {
  const known = /^(?:GET|HEAD|POST|PUT|DELETE|OPTIONS|PATCH)$/.test(method) ? method : "(other)";
  return `${at.toISOString()} ${known} ${kindOf(path)} ${status} ${Math.round(took)}ms`;
}
