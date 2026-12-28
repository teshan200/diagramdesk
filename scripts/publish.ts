/**
 * Builds the site and puts it on the gh-pages branch, which GitHub Pages serves.
 * The working folder and the current branch are left alone.
 */
import { execFileSync, execSync } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const dist = resolve("apps/web/dist");
const index = resolve(".git/publish-index");
const git = (...args: string[]) =>
  execFileSync("git", args, { encoding: "utf8", env: { ...process.env, GIT_INDEX_FILE: index } }).trim();

// GitHub Pages only serves files, so sharing is left out there.
execSync("npm run build", { stdio: "inherit", env: { ...process.env, BASE_PATH: "/diagramdesk/", VITE_SHARING: "off" } });
// Without this file, GitHub runs the site through Jekyll first.
writeFileSync(resolve(dist, ".nojekyll"), "");

rmSync(index, { force: true });
git(`--work-tree=${dist}`, "add", "--all", "--force", ".");
const tree = git("write-tree");
rmSync(index, { force: true });

const previous = git("ls-remote", "origin", "refs/heads/gh-pages").split(/\s/)[0];
if (previous) git("fetch", "--quiet", "origin", "gh-pages");
const message = `Publish ${git("rev-parse", "--short", "HEAD")}`;
const commit = git("commit-tree", tree, ...(previous ? ["-p", previous] : []), "-m", message);
git("push", "--quiet", "origin", `${commit}:refs/heads/gh-pages`);
console.log(`${message} pushed to gh-pages.`);
