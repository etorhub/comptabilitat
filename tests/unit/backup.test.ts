/**
 * The daily copy, with a fake `pg_dump` on the PATH.
 *
 * A failed dump used to be saved as an empty copy, and the rotation went on
 * deleting the good ones.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, rmSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const SCRIPT = join(import.meta.dir, "../../deploy/backup.sh");
const OLD = "comptabilitat-20200101-000000.sql.gz";

let root: string;
let dest: string;

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), "backup-"));
  dest = join(root, "copies");
  mkdirSync(dest);
  await Bun.write(join(dest, OLD), "an old good copy");
  const longAgo = new Date("2020-01-01");
  utimesSync(join(dest, OLD), longAgo, longAgo);
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

async function backup(pgDump: string): Promise<number> {
  const fake = join(root, "pg_dump");
  await Bun.write(fake, `#!/bin/sh\n${pgDump}\n`);
  chmodSync(fake, 0o755);
  return Bun.spawn(["sh", SCRIPT, "once"], {
    env: { PATH: `${root}:${process.env["PATH"]}`, BACKUP_DEST: dest },
    stdout: "ignore",
    stderr: "ignore",
  }).exited;
}

describe("the daily copy", () => {
  test("a good dump is saved whole and the old copies rotate", async () => {
    const code = await backup("echo 'select 1;'; echo '-- PostgreSQL database dump complete'");
    expect(code).toBe(0);
    const files = readdirSync(dest);
    expect(files).toHaveLength(1);
    expect(files[0]).not.toBe(OLD);
    const zipped = await Bun.file(join(dest, files[0] ?? "")).bytes();
    expect(new TextDecoder().decode(Bun.gunzipSync(zipped))).toContain("select 1;");
  });

  test("a failed dump leaves no file and deletes nothing", async () => {
    expect(await backup("echo 'select 1;'; exit 1")).toBe(1);
    expect(readdirSync(dest)).toEqual([OLD]);
  });

  test("a dump cut short is not a copy, even when pg_dump says it went well", async () => {
    expect(await backup("echo 'select 1;'")).toBe(1);
    expect(readdirSync(dest)).toEqual([OLD]);
  });
});
