/**
 * The Categories section of Configuració.
 */

import { html } from "hono/html";

import type { Html } from "../../lib/html.ts";
import { Tree, type TreeProps } from "./categories.fragment.ts";

export function CategoriesPage(props: Omit<TreeProps, "oob">): Html {
  return html`${Tree(props)}` as Html;
}
