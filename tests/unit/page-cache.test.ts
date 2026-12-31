/** The back button must not show the figures from before a change. */

import { expect, test } from "bun:test";
import { Hono } from "hono";
import { html } from "hono/html";

import { page } from "../../src/lib/http.ts";
import type { Html } from "../../src/lib/html.ts";

test("a whole page is never kept by the browser", async () => {
  const app = new Hono().get("/", (c) => page(c, html`<p>1 €</p>` as Html));
  expect((await app.request("/")).headers.get("Cache-Control")).toBe("no-store");
});
