/**
 * Publishes a version for what has reached master since the last tag.
 *
 * It writes the number in `package.json` and the changes in `CHANGELOG.md`,
 * commits both, and pushes the commit and the tag together. The workflow makes
 * the GitHub release out of the notes. Nobody approves anything: Portainer
 * builds whatever is on master, so the number has to be there and not in a pull
 * request that waits.
 *
 * Every read is of `origin/master`, not of the commit that started the run. If
 * another merge gets in first the push is refused, and it starts again from the
 * new tip.
 *
 *   bun run scripts/release.ts           # the version the titles ask for
 *   bun run scripts/release.ts 1.0.0     # that one
 */

import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";

import { isConventional } from "./commit-format.ts";

const SECTIONS: Record<string, string> = {
  feat: "Novetats",
  fix: "Correccions",
  perf: "Rendiment",
  revert: "Canvis desfets",
};

interface Change {
  type: string;
  breaking: boolean;
  text: string;
}

/** The changes that ask for a version. Any other title is left out. */
export function changesOf(titles: string[]): Change[] {
  return titles.filter(isConventional).flatMap((title) => {
    const [, type = "", bang, text = ""] =
      title.match(/^([a-z]+)(?:\([^)]*\))?(!)?: (.*)$/) ?? [];
    return SECTIONS[type] || bang ? [{ type, breaking: Boolean(bang), text }] : [];
  });
}

/** Before 1.0.0 a breaking change moves the middle number: 1.0.0 is a person's call. */
export function nextVersion(current: string, changes: Change[]): string {
  const [major = 0, minor = 0, patch = 0] = current.split(".").map(Number);
  const breaking = changes.some((change) => change.breaking);
  if (breaking && major > 0) return `${major + 1}.0.0`;
  if (breaking || changes.some((change) => change.type === "feat"))
    return `${major}.${minor + 1}.0`;
  return `${major}.${minor}.${patch + 1}`;
}

function section(title: string, changes: Change[]): string[] {
  if (changes.length === 0) return [];
  return [`### ${title}\n\n${changes.map((change) => `- ${change.text}`).join("\n")}\n`];
}

export function notesOf(changes: Change[]): string {
  const rest = changes.filter((change) => !change.breaking);
  return [
    ...section(
      "Cal fer alguna cosa a mà",
      changes.filter((change) => change.breaking),
    ),
    ...Object.entries(SECTIONS).flatMap(([type, title]) =>
      section(
        title,
        rest.filter((change) => change.type === type),
      ),
    ),
  ].join("\n");
}

function git(...args: string[]): string {
  const run = Bun.spawnSync(["git", ...args]);
  if (!run.success) throw new Error(`git ${args[0]}: ${run.stderr.toString()}`);
  return run.stdout.toString().trim();
}

function release(asked: string | undefined): boolean {
  git("fetch", "--tags", "origin", "master");
  git("checkout", "--detach", "--force", "origin/master");

  const tag = git("tag", "--list", "v*", "--merged", "HEAD", "--sort=-v:refname").split(
    "\n",
  )[0];
  const range = tag ? `${tag}..HEAD` : "HEAD";
  const changes = changesOf(git("log", "--format=%s", range).split("\n"));
  if (changes.length === 0 && !asked) {
    console.log(`[release] nothing to publish since ${tag ?? "the beginning"}.`);
    return true;
  }

  const manifest = readFileSync("package.json", "utf8");
  const written = (JSON.parse(manifest) as { version: string }).version;
  // Without a tag, the number in package.json is the first version.
  const version = asked ?? (tag ? nextVersion(tag.slice(1), changes) : written);
  const notes = notesOf(changes);

  writeFileSync(
    "package.json",
    manifest.replace(`"version": "${written}"`, `"version": "${version}"`),
  );
  const heading = "# Canvis\n";
  const before = existsSync("CHANGELOG.md") ? readFileSync("CHANGELOG.md", "utf8") : heading;
  const day = new Date().toISOString().slice(0, 10);
  writeFileSync(
    "CHANGELOG.md",
    before.replace(heading, () => `${heading}\n## ${version} (${day})\n\n${notes}`),
  );

  git("add", "package.json", "CHANGELOG.md");
  git("commit", "-m", `chore: release v${version}`);
  git("tag", `v${version}`);
  const push = Bun.spawnSync([
    "git",
    "push",
    "--atomic",
    "origin",
    "HEAD:refs/heads/master",
    `refs/tags/v${version}`,
  ]);
  if (!push.success) {
    console.error(push.stderr.toString());
    git("tag", "--delete", `v${version}`);
    return false;
  }

  console.log(`[release] v${version}\n\n${notes}`);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `tag=v${version}\n`);
  if (process.env.NOTES_FILE) writeFileSync(process.env.NOTES_FILE, notes);
  return true;
}

if (import.meta.main) {
  const asked = process.argv[2] || undefined;
  if (asked && !/^\d+\.\d+\.\d+$/.test(asked)) {
    console.error(`[release] "${asked}" is not a version. Write it as 1.0.0.`);
    process.exit(1);
  }
  let done = false;
  for (let attempt = 0; attempt < 3 && !done; attempt++) done = release(asked);
  if (!done) process.exit(1);
}
