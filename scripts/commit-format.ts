/**
 * Checks that commit titles follow Conventional Commits.
 *
 * release-please reads them on master to pick the next version and to write
 * CHANGELOG.md. It skips a title it cannot read without saying so, and then the
 * change is missing from the release.
 *
 *   bun run commits          # what this branch adds to origin/master
 *   bun run commits <base>   # what it adds to <base>
 *
 * PR_TITLE is checked too when it is set: a squash of several commits takes the
 * pull request's title, and a squash of only one takes the commit's.
 */

export const TYPES = [
  "feat",
  "fix",
  "perf",
  "refactor",
  "docs",
  "style",
  "test",
  "build",
  "ci",
  "chore",
  "revert",
] as const;

const TITLE = new RegExp(`^(?:${TYPES.join("|")})(?:\\([a-z0-9-]+\\))?!?: \\S`);

export function isConventional(title: string): boolean {
  return TITLE.test(title);
}

if (import.meta.main) {
  const base = process.argv[2] ?? "origin/master";
  const log = Bun.spawnSync(["git", "log", "--no-merges", "--format=%s", `${base}..HEAD`]);
  if (!log.success) {
    console.error(log.stderr.toString());
    process.exit(1);
  }

  const titles = log.stdout.toString().split("\n").filter(Boolean);
  if (process.env.PR_TITLE) titles.push(process.env.PR_TITLE);

  const wrong = titles.filter((title) => !isConventional(title));
  if (wrong.length > 0) {
    console.error("[commits] these titles do not follow Conventional Commits:\n");
    for (const title of wrong) console.error(`  ${title}`);
    console.error(`\nWrite "type: what it does", with one of: ${TYPES.join(", ")}.`);
    process.exit(1);
  }
  console.log(`[commits] ${titles.length} titles, all clean.`);
}
