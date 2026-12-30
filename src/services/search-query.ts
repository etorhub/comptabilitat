/**
 * What is typed in Cerca, turned into the filters Moviments already takes.
 *
 * Plain Catalan words and no syntax. What is recognised becomes a chip and a
 * query parameter of Moviments; the rest stays text, in `cerca`. That is the
 * whole contract: a search and its list in Moviments cannot disagree, because
 * they are the same address.
 *
 * It reads no database. The names it can recognise arrive as a `Vocabulary`,
 * which holds only what the person can already see in that espai.
 */

import { addDays, addMonths } from "../lib/time.ts";

export interface Vocabulary {
  /** Parents before their children: a name they share means the parent. */
  categories: { id: number; name: string }[];
  tags: string[];
  cards: string[];
  accounts: { id: number; name: string }[];
}

export type ChipKind =
  "import" | "sentit" | "data" | "categoria" | "etiqueta" | "compte" | "estat" | "espai";

export interface Chip {
  kind: ChipKind;
  /** The word before the value. States say it all by themselves. */
  label: string | null;
  value: string;
  /** The query without this chip. */
  without: string;
  /** The query with these same words as text, when they could also be text. */
  asText: string | null;
}

export interface ParsedQuery {
  chips: Chip[];
  /** What was not recognised, as typed. */
  text: string;
  /** The parameters of Moviments, `cerca` included. */
  params: [string, string][];
}

const FROM = "àáâäèéêëìíîïòóôöùúûüçñ";
const TO = "aaaaeeeeiiiioooouuuucn";
/** For SQL's `translate()`, so both sides fold the same letters. */
export const FOLD = { from: FROM, to: TO };

/** Lower case and without accents. It keeps the length, so offsets still hold. */
export function fold(text: string): string {
  return [...text.toLowerCase()].map((ch) => TO[FROM.indexOf(ch)] ?? ch).join("");
}

interface Word {
  raw: string;
  /** Folded, without the punctuation around it. */
  key: string;
}

interface Match {
  kind: ChipKind;
  label: string | null;
  value: string;
  params: [string, string][];
  words: number;
  /** The words mean something as text too. */
  ambiguous?: boolean;
}

/** A quoted phrase is one word, and it is always text. */
function split(query: string): Word[] {
  return (query.match(/"[^"]*"?|\S+/g) ?? []).map((raw) => ({
    raw,
    key: raw.startsWith('"') ? "" : fold(raw).replace(/^[,;]+|[,;]+$/g, ""),
  }));
}

const join = (words: Word[]) => words.map((word) => word.raw).join(" ");
const bare = (raw: string) => raw.replaceAll('"', "");

// --- Amounts ---------------------------------------------------------------

const NUMBER = String.raw`(?:\d{1,3}(?:\.\d{3})+|\d+)(?:[.,]\d{1,2})?`;

/** Cents, so that nothing is compared as a float. */
function cents(text: string): number {
  const decimals = /[.,](\d{1,2})$/.exec(text);
  const whole = (decimals ? text.slice(0, decimals.index) : text).replace(/\D/g, "");
  return Number(whole) * 100 + Number((decimals?.[1] ?? "").padEnd(2, "0") || 0);
}

const param = (value: number) => (value / 100).toFixed(2);

function euros(value: number): string {
  const text = param(value).replace(/\.00$/, "").replace(".", ",");
  return text.replace(/^\d+/, (whole) => whole.replace(/\B(?=(\d{3})+$)/g, "."));
}

function amountMatch(
  value: string,
  from: number | null,
  to: number | null,
  words: number,
): Match {
  const params: [string, string][] = [];
  if (from !== null) params.push(["import_min", param(from)]);
  if (to !== null) params.push(["import_max", param(Math.max(to, 0))]);
  return { kind: "import", label: "Import", value, params, words };
}

const EURO = String.raw`(?: ?€| euros?)?`;
const AMOUNTS: { pattern: RegExp; read: (groups: string[], words: number) => Match | null }[] =
  [
    {
      pattern: new RegExp(`^(?:entre )(${NUMBER})${EURO} i (${NUMBER})${EURO}$`),
      read: range,
    },
    { pattern: new RegExp(`^(${NUMBER}) ?[-–] ?(${NUMBER})${EURO}$`), read: range },
    {
      pattern: new RegExp(`^(?:>|mes de) ?(${NUMBER})${EURO}$`),
      read: ([a = ""], n) => amountMatch(`> ${euros(cents(a))} €`, cents(a) + 1, null, n),
    },
    {
      pattern: new RegExp(`^(?:<|menys de) ?(${NUMBER})${EURO}$`),
      read: ([a = ""], n) => amountMatch(`< ${euros(cents(a))} €`, null, cents(a) - 1, n),
    },
    {
      pattern: new RegExp(`^(?:≈|~|uns|unes) ?(${NUMBER})${EURO}$`),
      read: ([a = ""], n) => {
        const about = cents(a);
        return amountMatch(
          `≈ ${euros(about)} €`,
          Math.round(about * 0.9),
          Math.round(about * 1.1),
          n,
        );
      },
    },
    {
      // A bare integer stays text: "2" or "4017" are more often part of a name.
      pattern: new RegExp(String.raw`^((?:\d{1,3}(?:\.\d{3})+|\d+)[.,]\d{2})${EURO}$`),
      read: exact,
    },
    { pattern: new RegExp(`^(${NUMBER})(?: ?€| euros?)$`), read: exact },
  ];

function exact([a = ""]: string[], words: number): Match {
  return amountMatch(`${euros(cents(a))} €`, cents(a), cents(a), words);
}

function range([a = "", b = ""]: string[], words: number): Match | null {
  const [from, to] = [cents(a), cents(b)];
  if (from > to) return null;
  return amountMatch(`${euros(from)}–${euros(to)} €`, from, to, words);
}

// --- Dates -----------------------------------------------------------------

const MONTHS = [
  "gener",
  "febrer",
  "març",
  "abril",
  "maig",
  "juny",
  "juliol",
  "agost",
  "setembre",
  "octubre",
  "novembre",
  "desembre",
];
/** Not «mai» nor «marc», which are words and names of their own. */
const SHORT: Record<string, number> = {
  gen: 1,
  feb: 2,
  febr: 2,
  mar: 3,
  abr: 4,
  jun: 6,
  jul: 7,
  ag: 8,
  ago: 8,
  set: 9,
  oct: 10,
  nov: 11,
  des: 12,
};

function monthNumber(word: Word | undefined): number | null {
  if (word === undefined) return null;
  const key = word.key.replace(/\.$/, "");
  // «Marc» is somebody's name; the month needs its ç.
  if (key === "marc") return word.raw.toLowerCase().startsWith("març") ? 3 : null;
  const index = MONTHS.findIndex((name) => fold(name) === key);
  return index >= 0 ? index + 1 : (SHORT[key] ?? null);
}

const pad = (n: number) => String(n).padStart(2, "0");
const lastOfMonth = (month: string) => addDays(`${addMonths(month, 1)}-01`, -1);
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

function days(value: string, from: string, to: string, words: number): Match {
  return {
    kind: "data",
    label: "Data",
    value,
    params: [
      ["des", from],
      ["fins", to],
    ],
    words,
  };
}

function wholeMonth(month: string, words: number): Match {
  const name = MONTHS[Number(month.slice(5)) - 1] ?? "";
  return days(
    `${capital(name)} ${month.slice(0, 4)}`,
    `${month}-01`,
    lastOfMonth(month),
    words,
  );
}

function yearOf(word: Word | undefined, today: string): number | null {
  if (word === undefined || !/^(19|20)\d{2}$/.test(word.key)) return null;
  const year = Number(word.key);
  return year >= 1990 && year <= Number(today.slice(0, 4)) + 1 ? year : null;
}

/** The Monday of the week a day is in. */
function monday(day: string): string {
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
  return addDays(day, -((weekday + 6) % 7));
}

function relativeDate(phrase: string, words: number, today: string): Match | null {
  const month = today.slice(0, 7);
  const year = Number(today.slice(0, 4));
  switch (phrase.replace(/^(?:el|la) |^l'/, "")) {
    case "avui":
      return days("Avui", today, today, words);
    case "ahir":
      return days("Ahir", addDays(today, -1), addDays(today, -1), words);
    case "aquesta setmana":
      return days("Aquesta setmana", monday(today), addDays(monday(today), 6), words);
    case "setmana passada": {
      const start = addDays(monday(today), -7);
      return days("La setmana passada", start, addDays(start, 6), words);
    }
    case "aquest mes":
      return wholeMonth(month, words);
    case "mes passat":
      return wholeMonth(addMonths(month, -1), words);
    case "aquest any":
      return days(String(year), `${year}-01-01`, `${year}-12-31`, words);
    case "any passat":
      return days(String(year - 1), `${year - 1}-01-01`, `${year - 1}-12-31`, words);
    default:
      return null;
  }
}

function dateMatch(words: Word[], today: string): Match | null {
  for (let n = Math.min(3, words.length); n > 0; n -= 1) {
    const phrase = words
      .slice(0, n)
      .map((word) => word.key)
      .join(" ");
    const found = relativeDate(phrase, n, today);
    if (found) return found;
  }

  const [first, second, third] = words;
  const month = monthNumber(first);
  if (month !== null) {
    const of = second?.key === "de" || second?.key === "del";
    const year = yearOf(of ? third : second, today);
    if (year !== null) return wholeMonth(`${year}-${pad(month)}`, of ? 3 : 2);
    // Without a year, the latest one that has started.
    const thisYear = Number(today.slice(0, 4));
    const started = `${thisYear}-${pad(month)}` <= today.slice(0, 7);
    return wholeMonth(`${started ? thisYear : thisYear - 1}-${pad(month)}`, 1);
  }

  const year = yearOf(first, today);
  if (year !== null) return days(String(year), `${year}-01-01`, `${year}-12-31`, 1);

  const day = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))?$/.exec(first?.key ?? "");
  if (!day) return null;
  const monthDay = `${pad(Number(day[2]))}-${pad(Number(day[1]))}`;
  const typed = day[3];
  let on = `${typed === undefined ? today.slice(0, 4) : typed.padStart(4, "20")}-${monthDay}`;
  if (typed === undefined && on > today) on = `${Number(today.slice(0, 4)) - 1}-${monthDay}`;
  // «31/02» is no day: it would come back as another one.
  const real = new Date(`${on}T00:00:00Z`);
  if (Number.isNaN(real.getTime()) || real.toISOString().slice(0, 10) !== on) return null;
  return days(`${Number(day[1])}/${Number(day[2])}/${on.slice(0, 4)}`, on, on, 1);
}

// --- States and names ------------------------------------------------------

const STATES: Record<string, Omit<Match, "words">> = {
  ingressos: {
    kind: "sentit",
    label: null,
    value: "Ingressos",
    params: [["sentit", "ingressos"]],
  },
  despeses: {
    kind: "sentit",
    label: null,
    value: "Despeses",
    params: [["sentit", "despeses"]],
  },
  "per revisar": {
    kind: "estat",
    label: null,
    value: "Per revisar",
    params: [["revisio", "1"]],
  },
  "sense categoria": {
    kind: "estat",
    label: null,
    value: "Sense categoria",
    params: [["sense_classificar", "1"]],
  },
  recurrents: {
    kind: "estat",
    label: null,
    value: "Recurrents",
    params: [["recurrents", "1"]],
  },
  transferencies: {
    kind: "estat",
    label: null,
    value: "Transferències",
    params: [
      ["tipus", "transferencia"],
      ["traspassos", "1"],
    ],
  },
};

/** How many of the first words spell this name, or 0. */
function spells(words: Word[], name: string): number {
  const parts = fold(name).split(/\s+/).filter(Boolean);
  if (parts.length === 0 || parts.length > words.length) return 0;
  return parts.every((part, i) => words[i]?.key === part) ? parts.length : 0;
}

/** The longest name wins: «Compte Personal» before «Compte». */
function longest<T>(words: Word[], items: T[], nameOf: (item: T) => string) {
  let best: { item: T; words: number } | null = null;
  for (const item of items) {
    const n = spells(words, nameOf(item));
    if (n > (best?.words ?? 0)) best = { item, words: n };
  }
  return best;
}

function nameMatch(words: Word[], vocabulary: Vocabulary): Match | null {
  const key = words[0]?.key ?? "";

  if (key.startsWith("#")) {
    const tag = vocabulary.tags.find((name) => fold(name) === key.slice(1));
    // A tag may have spaces, and then its words come one after the other.
    const spaced = longest(
      [{ raw: "", key: key.slice(1) }, ...words.slice(1)],
      vocabulary.tags,
      (name) => name,
    );
    const name = spaced?.item ?? tag;
    if (name === undefined) return null;
    return {
      kind: "etiqueta",
      label: "Etiqueta",
      value: name,
      params: [["etiqueta", name]],
      words: spaced?.words ?? 1,
    };
  }

  const card = /^[·*•](\d{4})$/.exec(key)?.[1];
  if (card !== undefined && vocabulary.cards.includes(card)) {
    return {
      kind: "compte",
      label: "Targeta",
      value: `·${card}`,
      params: [["targeta", card]],
      words: 1,
    };
  }

  const account = longest(words, vocabulary.accounts, (item) => item.name);
  const category = longest(words, vocabulary.categories, (item) => item.name);
  if (account && account.words >= (category?.words ?? 0)) {
    return {
      kind: "compte",
      label: "Compte",
      value: account.item.name,
      params: [["compte", String(account.item.id)]],
      words: account.words,
      ambiguous: true,
    };
  }
  if (!category) return null;
  return {
    kind: "categoria",
    label: "Categoria",
    value: category.item.name,
    params: [["categoria", String(category.item.id)]],
    words: category.words,
    ambiguous: true,
  };
}

function matchAt(words: Word[], vocabulary: Vocabulary, today: string): Match | null {
  if (words[0]?.key === "") return null;

  for (let n = Math.min(6, words.length); n > 0; n -= 1) {
    const phrase = words
      .slice(0, n)
      .map((word) => word.key)
      .join(" ");
    const state = STATES[phrase];
    if (state) return { ...state, words: n };
    for (const { pattern, read } of AMOUNTS) {
      const groups = pattern.exec(phrase);
      const found = groups ? read(groups.slice(1), n) : null;
      if (found) return found;
    }
  }
  return dateMatch(words, today) ?? nameMatch(words, vocabulary);
}

/** Words that only held the others together: «combustible de novembre». */
const GLUE = new Set([
  "de",
  "del",
  "d'",
  "el",
  "la",
  "els",
  "les",
  "al",
  "a",
  "i",
  "en",
  "amb",
]);

/**
 * «a pardals»: another espai the person can open. It is read before the rest,
 * because the names of everything else depend on which espai it is.
 */
export function targetEspai<T extends { name: string }>(
  query: string,
  espais: T[],
): { espai: T; chip: Chip } | null {
  const words = split(query);
  for (let i = 0; i < words.length - 1; i += 1) {
    if (words[i]?.key !== "a") continue;
    const found = longest(words.slice(i + 1), espais, (espai) => espai.name);
    if (!found) continue;
    const rest = [...words.slice(0, i), ...words.slice(i + 1 + found.words)];
    return {
      espai: found.item,
      chip: {
        kind: "espai",
        label: "Espai",
        value: found.item.name,
        without: join(rest),
        asText: null,
      },
    };
  }
  return null;
}

export function parseQuery(query: string, vocabulary: Vocabulary, today: string): ParsedQuery {
  const words = split(query);
  const chips: Chip[] = [];
  const params: [string, string][] = [];
  const left: Word[] = [];
  // One of each kind: a second category would leave no movement at all.
  const used = new Set<ChipKind>();

  for (let i = 0; i < words.length;) {
    const word = words[i];
    if (word === undefined) break;
    const match = matchAt(words.slice(i), vocabulary, today);
    if (match === null || used.has(match.kind)) {
      left.push(word);
      i += 1;
      continue;
    }
    used.add(match.kind);
    params.push(...match.params);
    const before = words.slice(0, i);
    const own = words.slice(i, i + match.words);
    const after = words.slice(i + match.words);
    chips.push({
      kind: match.kind,
      label: match.label,
      value: match.value,
      without: join([...before, ...after]),
      asText: match.ambiguous
        ? join([...before, { raw: `"${join(own)}"`, key: "" }, ...after])
        : null,
    });
    i += match.words;
  }

  const meaningful = chips.length === 0 || left.some((word) => !GLUE.has(word.key));
  const text = meaningful ? bare(join(left)).trim() : "";
  if (text !== "") params.push(["cerca", text]);
  // Moviments starts at this month when it is told nothing; Cerca never does.
  if (!used.has("data")) params.push(["periode", "tot"]);
  return { chips, text, params };
}
