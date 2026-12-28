export function githubFrom({ GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET }: NodeJS.ProcessEnv) {
  return GITHUB_CLIENT_ID && GITHUB_CLIENT_SECRET
    ? { clientId: GITHUB_CLIENT_ID, clientSecret: GITHUB_CLIENT_SECRET }
    : undefined;
}

export const listFrom = (text = "") =>
  text
    .split(/[\s,]+/)
    .map((item) => item.toLowerCase())
    .filter(Boolean);
