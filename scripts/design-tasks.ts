/**
 * The redesign queue.
 *
 * `docs/design/tasks/` holds one file per task. The index in
 * `docs/design/tasks/README.md` is generated from those files, the same way
 * `docs/reference.md` is generated from the code: a list kept by hand drifts,
 * and a drifted list is how an agent rebuilds work that already shipped.
 */

import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

export const TASKS_DIR = "docs/design/tasks";

const STATUSES = ["ready", "blocked", "done", "needs-decision"] as const;
const HEADINGS = ["## Do", "## Do not", "## Done when", "## Verify"] as const;
const HEADER_KEYS = ["Status", "Depends", "Touches", "Screen"] as const;

export type TaskStatus = (typeof STATUSES)[number];

export interface DesignTask {
  id: string;
  title: string;
  status: TaskStatus;
  depends: string[];
  touches: string[];
  screen: string;
  file: string;
}

function fail(file: string, message: string): never {
  throw new Error(`${file}: ${message}`);
}

function isStatus(value: string): value is TaskStatus {
  return (STATUSES as readonly string[]).includes(value);
}

/** One task file. The header is four lines, in a fixed order, so it can be checked. */
export function parseDesignTask(file: string, text: string): DesignTask {
  const lines = text.split("\n");
  const titleLine = lines[0] ?? "";
  const titleMatch = /^# (\d{2})\. (.+)$/.exec(titleLine);
  if (titleMatch === null) {
    fail(file, 'the first line must be "# NN. Title"');
  }
  const id = titleMatch[1] ?? "";
  const title = titleMatch[2] ?? "";
  const prefix = file.split("/").pop() ?? file;
  if (!prefix.startsWith(`${id}-`) || !prefix.endsWith(".md")) {
    fail(file, `the file name must start with ${id}-`);
  }

  const header: Record<string, string> = {};
  let index = 1;
  if ((lines[index] ?? "") === "") index += 1;
  for (const key of HEADER_KEYS) {
    const line = lines[index] ?? "";
    const match = /^([A-Za-z]+): (.+)$/.exec(line);
    if (match === null || match[1] !== key) {
      fail(file, `line ${index + 1} must be "${key}: …"`);
    }
    header[key] = match[2] ?? "";
    index += 1;
  }
  if ((lines[index] ?? "") !== "") {
    fail(file, "the header must be followed by a blank line");
  }

  const status = header.Status ?? "";
  if (!isStatus(status)) {
    fail(file, `status must be one of ${STATUSES.join(", ")}`);
  }

  const depends =
    header.Depends === "none"
      ? []
      : (header.Depends ?? "")
          .split(",")
          .map((part) => part.trim())
          .filter((part) => part !== "");
  for (const dep of depends) {
    if (!/^\d{2}$/.test(dep)) fail(file, `dependency "${dep}" is not a task id`);
    if (dep === id) fail(file, "a task cannot depend on itself");
  }

  const touches =
    header.Touches === "none"
      ? []
      : (header.Touches ?? "")
          .split(",")
          .map((part) => part.trim())
          .filter((part) => part !== "");

  const body = lines.slice(index + 1).join("\n");
  for (const heading of HEADINGS) {
    if (!new RegExp(`^${heading}$`, "m").test(body)) {
      fail(file, `missing "${heading}"`);
    }
  }

  return {
    id,
    title,
    status,
    depends,
    touches,
    screen: header.Screen ?? "",
    file: prefix,
  };
}

function cycles(tasks: readonly DesignTask[]): void {
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const visiting = new Set<string>();
  const visited = new Set<string>();

  function walk(id: string): void {
    if (visited.has(id)) return;
    if (visiting.has(id)) fail(byId.get(id)?.file ?? id, "dependency cycle");
    visiting.add(id);
    for (const dep of byId.get(id)?.depends ?? []) walk(dep);
    visiting.delete(id);
    visited.add(id);
  }

  for (const task of tasks) walk(task.id);
}

/** Every task under `docs/design/tasks/`, except the index. */
export async function loadDesignTasks(root: string): Promise<DesignTask[]> {
  const directory = join(root, TASKS_DIR);
  const names = (await readdir(directory))
    .filter((name) => /^\d{2}-.+\.md$/.test(name))
    .toSorted();
  const tasks: DesignTask[] = [];
  for (const name of names) {
    const text = await readFile(join(directory, name), "utf8");
    tasks.push(parseDesignTask(`${TASKS_DIR}/${name}`, text));
  }

  const ids = new Set<string>();
  for (const task of tasks) {
    if (ids.has(task.id)) fail(task.file, `duplicate id ${task.id}`);
    ids.add(task.id);
  }
  for (const task of tasks) {
    for (const dep of task.depends) {
      if (!ids.has(dep)) fail(task.file, `depends on ${dep}, which has no file`);
    }
  }
  cycles(tasks);
  return tasks;
}

/**
 * The task a session takes. The lowest id that is `ready` and whose
 * dependencies are all `done`. `blocked` and `needs-decision` are never it.
 */
export function nextTask(tasks: readonly DesignTask[]): DesignTask | null {
  const done = new Set(tasks.filter((task) => task.status === "done").map((task) => task.id));
  const eligible = tasks
    .filter((task) => task.status === "ready" && task.depends.every((id) => done.has(id)))
    .toSorted((a, b) => Number(a.id) - Number(b.id));
  return eligible[0] ?? null;
}

function cell(task: DesignTask, field: "depends" | "touches"): string {
  const values = task[field];
  if (values.length === 0) return "—";
  return values.map((value) => `\`${value}\``).join(", ");
}

/** The queue, as markdown. The procedure around it is written by hand. */
export function renderTaskQueue(tasks: readonly DesignTask[]): string {
  const next = nextTask(tasks);
  const opening =
    next === null
      ? "Nothing is eligible. Do not start a task."
      : `The next task is **${next.id}. ${next.title}**.`;

  const rows = tasks.map((task) => {
    const take = next?.id === task.id ? "next" : "";
    return `| ${task.id} | [${task.title}](${task.file}) | ${task.status} | ${take} | ${cell(task, "depends")} | ${cell(task, "touches")} | ${task.screen} |`;
  });

  const waiting = tasks.filter((task) => task.status === "needs-decision");
  const blocked = tasks.filter((task) => task.status === "blocked");
  const notes: string[] = [];
  if (waiting.length > 0) {
    notes.push(
      `Waiting on a person: ${waiting.map((task) => `${task.id} ${task.title}`).join("; ")}. An agent does not take these.`,
    );
  }
  if (blocked.length > 0) {
    notes.push(`Not designed, do not start: ${blocked.map((task) => task.id).join(", ")}.`);
  }

  return [
    opening,
    "",
    "| Id | Task | Status | Take | Depends | Touches | Screen |",
    "| -- | ---- | ------ | ---- | ------- | ------- | ------ |",
    ...rows,
    ...(notes.length > 0 ? ["", ...notes] : []),
  ].join("\n");
}
