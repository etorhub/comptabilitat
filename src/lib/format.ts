/**
 * Money and dates on screen, in Catalan.
 *
 * The rules are in `docs/design`. Amounts stay `Decimal` until this module,
 * and `toNumber()` happens here, at the `Intl` boundary. Calendar dates are
 * `YYYY-MM-DD` read at UTC midnight and formatted in Europe/Madrid, so the
 * server's zone cannot move the day.
 *
 * Lists drop the "de": «10 des.», not «10 de des.».
 */

import { Decimal, money as decimal, type MoneyString } from "./money.ts";
import { daysBetween, LOCAL_TZ, localDateOf } from "./time.ts";

const MINUS = "−";

type Amount = MoneyString | Decimal | number | null | undefined;

function asNumber(value: Amount): number {
  return decimal(value).toNumber();
}

const eurSigned = new Intl.NumberFormat("ca-ES", {
  style: "currency",
  currency: "EUR",
  signDisplay: "exceptZero",
  useGrouping: "always",
});

const eurPlain = new Intl.NumberFormat("ca-ES", {
  style: "currency",
  currency: "EUR",
  useGrouping: "always",
});

const eurEstimate = new Intl.NumberFormat("ca-ES", {
  maximumFractionDigits: 0,
  useGrouping: "always",
});

const zone = { timeZone: LOCAL_TZ } as const;

const dayShort = new Intl.DateTimeFormat("ca-ES", {
  day: "numeric",
  month: "short",
  ...zone,
});

const dayLong = new Intl.DateTimeFormat("ca-ES", {
  weekday: "long",
  day: "numeric",
  month: "long",
  ...zone,
});

const monthTick = new Intl.DateTimeFormat("ca-ES", { month: "short", ...zone });

/** des. 2025 (the ends of a period). */
export function shortMonth(month: string): string {
  const date = new Date(`${month.slice(0, 7)}-01T00:00:00Z`);
  return `${monthTick.format(date)} ${month.slice(0, 4)}`;
}

/** −13,72 € · +2.150,00 € · 0,00 € (lists, rows, totals that carry a sign). */
export function money(value: Amount): string {
  return eurSigned.format(asNumber(value)).replace(/-/g, MINUS);
}

/** 2.840,15 € without a sign (balances and absolute totals). */
export function balance(value: Amount): string {
  return eurPlain.format(asNumber(value)).replace(/-/g, MINUS);
}

/** ≈ 2.390 € (forecast figures). */
export function estimate(value: Amount): string {
  return `≈ ${eurEstimate.format(asNumber(value)).replace(/-/g, MINUS)}\u00a0€`;
}

/** CSS class for an amount. Not applied yet: the classes live in components.css. */
export function amountClass(value: number): string {
  return value > 0 ? "amt pos" : value === 0 ? "amt zero" : "amt";
}

function asDate(value: Date | string): Date {
  if (value instanceof Date) return value;
  return new Date(`${value.slice(0, 10)}T00:00:00Z`);
}

/** 10 des. (lists and tables). */
export function shortDate(value: Date | string): string {
  return dayShort.format(asDate(value)).replace(/ (de |d['’])/, " ");
}

/** Dijous, 10 de desembre (day headers). */
export function dayHeader(value: Date | string): string {
  const text = dayLong.format(asDate(value));
  return text.charAt(0).toUpperCase() + text.slice(1);
}

const monthLong = new Intl.DateTimeFormat("ca-ES", { month: "long", ...zone });

const dayMonth = new Intl.DateTimeFormat("ca-ES", {
  day: "numeric",
  month: "long",
  ...zone,
});

/** «el 10 de gener», «l'1 d'abril», «de l'11 de maig»: the article agrees. */
export function onDay(value: Date | string, article: "el" | "del" = "el"): string {
  const text = dayMonth.format(asDate(value));
  const elided = /^(1|11) /.test(text);
  if (article === "el") return elided ? `l'${text}` : `el ${text}`;
  return elided ? `de l'${text}` : `del ${text}`;
}

/** 2.390 €, rounded, for a sentence that already says «uns». */
export function rounded(value: Amount): string {
  return `${eurEstimate.format(asNumber(value)).replace(/-/g, MINUS)}\u00a0€`;
}

const eurChange = new Intl.NumberFormat("ca-ES", {
  maximumFractionDigits: 0,
  signDisplay: "exceptZero",
  useGrouping: "always",
});

/** +47 € · −24 € (how much something moved, without the cents). */
export function change(value: Amount): string {
  return `${eurChange.format(asNumber(value)).replace(/-/g, MINUS)}\u00a0€`;
}

/** 0.136 is «+14 %». */
export function percentChange(ratio: number): string {
  return `${eurChange.format(ratio * 100).replace(/-/g, MINUS)}\u00a0%`;
}

const unitPrice = new Intl.NumberFormat("ca-ES", {
  minimumFractionDigits: 3,
  maximumFractionDigits: 3,
  useGrouping: "always",
});

/** 0,158 € (what a kWh or a cubic metre costs). */
export function price(value: Amount): string {
  return `${unitPrice.format(asNumber(value))}\u00a0€`;
}

const units = new Intl.NumberFormat("ca-ES", {
  maximumFractionDigits: 3,
  useGrouping: "always",
});

/** 331 · 1.204,5 (a consumption, without its unit). */
export function quantity(value: Amount): string {
  return units.format(asNumber(value)).replace(/-/g, MINUS);
}

/** novembre (buttons and period labels). */
export function monthName(value: Date | string): string {
  return monthLong.format(asDate(value));
}

/** «al novembre», «a l'octubre». */
export function inMonth(value: string): string {
  const name = monthName(value);
  return /^[aeiou]/.test(name) ? `a l'${name}` : `al ${name}`;
}

/** «el novembre», «l'octubre»; with "del", «del novembre», «de l'octubre». */
export function theMonth(value: string, article: "el" | "del" = "el"): string {
  const name = monthName(value);
  const elided = /^[aeiou]/.test(name);
  if (article === "el") return elided ? `l'${name}` : `el ${name}`;
  return elided ? `de l'${name}` : `del ${name}`;
}

/** «cap al 5 de gener», «cap a l'1 d'abril». */
export function aroundDay(value: string): string {
  return `cap a ${onDay(value)}`.replace("cap a el ", "cap al ");
}

/** «de març», «d'abril». */
export function ofMonth(value: string): string {
  const name = monthName(value);
  return /^[aeiou]/.test(name) ? `d'${name}` : `de ${name}`;
}

/** «novembre del 2026», «juliol i agost del 2026», «de març a novembre del 2026». */
export function monthSpan(from: string, to: string): string {
  const [first, last] = [`${from.slice(0, 7)}-01`, `${to.slice(0, 7)}-01`];
  const year = last.slice(0, 4);
  if (first === last) return `${monthName(last)} del ${year}`;
  if (first.slice(0, 4) !== year) {
    return `${ofMonth(first)} del ${first.slice(0, 4)} a ${monthName(last)} del ${year}`;
  }
  return Number(last.slice(5, 7)) - Number(first.slice(5, 7)) === 1
    ? `${monthName(first)} i ${monthName(last)} del ${year}`
    : `${ofMonth(first)} a ${monthName(last)} del ${year}`;
}

const clock = new Intl.DateTimeFormat("ca-ES", {
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  ...zone,
});

/** «avui», «ahir» or «8 des.», in lower case for the middle of a sentence. */
export function recentDay(day: string, today: string): string {
  const ago = daysBetween(day, today);
  return ago === 0 ? "avui" : ago === 1 ? "ahir" : shortDate(day);
}

/** «avui a les 06:30», «ahir a la 01:15», «8 des. a les 06:30». */
export function syncedAt(at: Date, today = localDateOf(new Date())): string {
  const time = clock.format(at);
  return `${recentDay(localDateOf(at), today)} a ${time.startsWith("01") ? "la" : "les"} ${time}`;
}

/** «fins al 28 feb.», with the year when it is not this one. */
export function untilDay(at: Date, today = localDateOf(new Date())): string {
  const day = localDateOf(at);
  const year = day.slice(0, 4) === today.slice(0, 4) ? "" : ` ${day.slice(0, 4)}`;
  const text = `${shortDate(day)}${year}`;
  return /^(1|11) /.test(text) ? `fins a l'${text}` : `fins al ${text}`;
}

/** The greeting for the local hour. */
export function greeting(now = new Date()): string {
  const hour = Number(clock.format(now).slice(0, 2));
  if (hour >= 6 && hour < 14) return "Bon dia";
  return hour >= 14 && hour < 20 ? "Bona tarda" : "Bon vespre";
}

/** ES91····1330. The only form of an IBAN that ever reaches a template. */
export function maskIban(iban: string): string {
  const compact = iban.replace(/\s/g, "");
  if (compact.length <= 8) return compact ? "····" : "";
  return `${compact.slice(0, 4)}····${compact.slice(-4)}`;
}

/** des. (chart ticks). */
export function tick(value: Date | string): string {
  return monthTick.format(asDate(value));
}

/** avui · ahir · fa 3 dies (alerts and activity). */
export function relative(value: Date, now = new Date()): string {
  const days = daysBetween(localDateOf(value), localDateOf(now));
  if (days <= 0) return "avui";
  if (days === 1) return "ahir";
  if (days < 7) return `fa ${days} dies`;
  return shortDate(value);
}

/** Novembre de 2026: the first letter of a label. */
export function capitalized(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
