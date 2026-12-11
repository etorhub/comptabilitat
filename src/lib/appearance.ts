/**
 * The person's appearance: Sistema, Clar or Fosc.
 *
 * The database is the source of truth for a signed-in person. A `theme`
 * cookie mirrors it so the first paint is already right, including the login
 * page, which has no session yet.
 */

import type { Context } from "hono";
import { getCookie, setCookie } from "hono/cookie";

import { THEMES, type ThemeChoice } from "../db/schema/enums.ts";

export type { ThemeChoice };
import { config } from "./config.ts";

export const THEME_COOKIE = "theme";

/** One year, in seconds. */
export const THEME_MAX_AGE = 60 * 60 * 24 * 365;

export function parseTheme(value: string | null | undefined): ThemeChoice {
  if (value && (THEMES as readonly string[]).includes(value)) return value as ThemeChoice;
  return "system";
}

/** Signed-in people use the column. Everyone else uses the cookie. */
export function themeFromRequest(c: Context): ThemeChoice {
  const user = c.get("user");
  if (user) return parseTheme(user.theme);
  return parseTheme(getCookie(c, THEME_COOKIE));
}

export function setThemeCookie(c: Context, theme: ThemeChoice): void {
  setCookie(c, THEME_COOKIE, theme, {
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: "Lax",
    path: "/",
    maxAge: THEME_MAX_AGE,
  });
}

/**
 * `data-theme` on `<html>`. Nothing for Sistema, so the stylesheet follows
 * the device. Old pages stay light whatever was chosen.
 */
export function themeAttribute(theme: ThemeChoice, forceLight: boolean): string {
  if (forceLight || theme === "light") return 'data-theme="light"';
  if (theme === "dark") return 'data-theme="dark"';
  return "";
}

/**
 * Browser chrome. An explicit choice sends only its own colour. These are
 * the canvas colours from the tokens (`--bg` light and dark); `theme-color`
 * does not accept a CSS variable.
 */
export function themeHead(theme: ThemeChoice, forceLight: boolean): string {
  if (forceLight) {
    return `<meta name="color-scheme" content="light" />
      <meta name="theme-color" content="#F4F5F7" />`;
  }
  if (theme === "light") {
    return `<meta name="color-scheme" content="light dark" />
      <meta name="theme-color" content="#F4F5F7" />`;
  }
  if (theme === "dark") {
    return `<meta name="color-scheme" content="light dark" />
      <meta name="theme-color" content="#0E1014" />`;
  }
  return `<meta name="color-scheme" content="light dark" />
    <meta name="theme-color" content="#F4F5F7" media="(prefers-color-scheme: light)" />
    <meta name="theme-color" content="#0E1014" media="(prefers-color-scheme: dark)" />`;
}
