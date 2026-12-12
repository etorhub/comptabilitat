import { describe, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import {
  loadDesignTasks,
  nextTask,
  type DesignTask,
  type TaskStatus,
} from "../../scripts/design-tasks.ts";

const root = join(import.meta.dir, "../..");

function fixture(id: string, status: TaskStatus, depends: string[] = []): DesignTask {
  return { id, title: id, status, depends, touches: [], screen: "", file: `${id}-x.md` };
}

describe("design task queue", () => {
  test("the next task is the first ready one whose dependencies are done", () => {
    const tasks = [
      fixture("00", "needs-decision"),
      fixture("01", "done"),
      fixture("02", "blocked"),
      fixture("03", "ready", ["02"]),
      fixture("05", "ready"),
      fixture("04", "ready", ["01"]),
    ];
    expect(nextTask(tasks)?.id).toBe("04");
    expect(nextTask([fixture("01", "done")])).toBeNull();
  });

  test("every task file parses and is linked", async () => {
    const tasks = await loadDesignTasks(root);
    expect(tasks.length).toBeGreaterThan(0);

    const screens = await readFile(join(root, "docs/design/SCREENS.md"), "utf8");
    const handoff = await readFile(join(root, "docs/design/HANDOFF.md"), "utf8");
    const linked = screens + handoff;
    expect(screens.includes("- [ ]")).toBe(false);
    expect(screens.includes("- [x]")).toBe(false);

    for (const task of tasks) {
      expect(linked.includes(task.file)).toBe(true);
    }

    const procedure = await readFile(join(root, "docs/design/tasks/README.md"), "utf8");
    expect(procedure.includes("origin/master")).toBe(true);
    expect(procedure.includes("Bugbot")).toBe(true);
    expect(procedure.includes("Unslop")).toBe(true);
  });
});
