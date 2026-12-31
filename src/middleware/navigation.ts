/**
 * Nobody stays on a fragment.
 *
 * A browser that opens a fragment's address as a page (a restored tab, a
 * bookmark, a reload) is sent to the page it belongs to. `Accept` tells them
 * apart: a navigation asks for `text/html`, htmx asks for anything. Unlike
 * `Sec-Fetch-Mode`, browsers send it over plain HTTP too.
 *
 * It looks at nothing but the address, so an espai you cannot open and one that
 * does not exist still answer the same.
 */

import type { MiddlewareHandler } from "hono";

import { pageOfFragment } from "../lib/page-address.ts";

export const navigationMiddleware: MiddlewareHandler = async (c, next) => {
  if (c.req.method === "GET" && c.req.header("Accept")?.includes("text/html")) {
    const { pathname, search } = new URL(c.req.url);
    const page = pageOfFragment(pathname);
    if (page !== null) return c.redirect(page + search, 303);
  }
  await next();
};
