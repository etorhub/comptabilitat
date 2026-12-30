/**
 * What Cerca answers: chips, groups and the summary.
 *
 * Every result is a link in a listbox. `public/cerca.js` only moves the
 * selection and clicks it, so what ↵ does is what the mouse does.
 */

import { html, raw } from "hono/html";

import { Amount, Icon, initialOf, safeColor, type IconName } from "../../components/ui.ts";
import type { AlertStatus, Ledger } from "../../db/schema/index.ts";
import { balance, shortDate } from "../../lib/format.ts";
import type { Html } from "../../lib/html.ts";
import { money, toMoneyString, type MoneyString } from "../../lib/money.ts";
import { addDays, addMonths, localDateOf } from "../../lib/time.ts";
import { fold, type Chip } from "../../services/search-query.ts";
import type { NamesFound } from "../../services/search.ts";
import type { TransactionsPage, TransactionView } from "../../services/transactions.ts";
import type { Place } from "./search.places.ts";
import type { Group } from "./search.schema.ts";

export interface EspaiResults {
  espai: Pick<Ledger, "id" | "code" | "name" | "color">;
  chips: Chip[];
  text: string;
  movements: TransactionsPage;
  average: MoneyString;
  /** The same set, in Moviments. */
  href: string;
  withTransfers: boolean;
  /** Null once there is a chip: then the results are movements only. */
  names: NamesFound | null;
  places: Place[];
}

interface ResultsProps {
  code: string;
  query: string;
  group: Group;
  chips: Chip[];
  results: EspaiResults[];
  /** Espais whose name matches. */
  espais: Pick<Ledger, "id" | "code" | "name" | "color">[];
  everywhere: boolean;
  hasOthers: boolean;
}

interface Option {
  title: unknown;
  meta: unknown;
  lead: Html;
  amount?: MoneyString | null | undefined;
  href: string;
  theme?: "light" | "dark" | undefined;
}

interface Section {
  group: Group;
  title: string;
  count: number;
  options: Option[];
}

const dot = (color: string) =>
  html`<span class="dot" style="background:${safeColor(color)}"></span>` as Html;
const icon = (name: IconName) =>
  html`<span class="cerca-icona">${Icon(name, "sm")}</span>` as Html;
const movementsWord = (n: number) => (n === 1 ? "1 moviment" : `${n} moviments`);

/** The part that was typed, in bold. */
function marked(name: string, text: string): Html {
  const letters = [...name];
  const at = text === "" ? -1 : [...fold(name)].join("").indexOf(fold(text));
  if (at < 0) return html`${name}` as Html;
  const end = at + [...text].length;
  return html`${letters.slice(0, at).join("")}<b>${letters.slice(at, end).join("")}</b>${letters
    .slice(end)
    .join("")}` as Html;
}

// --- The empty box ---------------------------------------------------------

/** What can be typed, with names of this espai so that every example works. */
export function Start(props: {
  category: string | undefined;
  tag: string | undefined;
  other: string | undefined;
  places: Place[];
}): Html {
  const { category, tag, other } = props;
  const examples: [string | undefined, string][] = [
    ["13,72", "Aquest import exacte"],
    ["≈ 50", "Al voltant de 50 € (±10 %)"],
    ["> 100", "Més de 100 €; també 20–50"],
    ["el mes passat", "Un mes, un dia o un any"],
    [category?.toLocaleLowerCase("ca"), "Una categoria"],
    [tag === undefined ? undefined : `#${tag}`, "Una etiqueta"],
    ["per revisar", "Un estat: també recurrents i transferències"],
    [other === undefined ? undefined : `a ${other}`, "Un altre espai teu"],
  ];
  return html`<div class="cerca-cos">
    <div class="cerca-llista" id="cerca-llista" role="listbox" aria-label="Accions">
      ${Options([
        {
          group: "llocs",
          title: "Accions",
          count: 0,
          options: props.places.map(placeOption("")),
        },
      ])}
    </div>
    <section class="cerca-costat">
      <h3 class="t-overline">Què pots escriure</h3>
      <ul class="llista-neta cerca-exemples">
        ${examples.map(([text, what]) =>
          text === undefined
            ? ""
            : html`<li>
                <button type="button" class="cerca-exemple" data-q="${text}">
                  <span class="spec">${text}</span><span class="t-small t-2">${what}</span>
                </button>
              </li>`,
        )}
      </ul>
      <p class="t-caption">
        També el nom d'un comerç, el text del banc o una nota. Combina'ls com vulguis: el que
        s'entén es converteix en un filtre.
      </p>
    </section>
  </div>` as Html;
}

// --- Results ---------------------------------------------------------------

const TABS: { group: Group; label: string }[] = [
  { group: "tot", label: "Tot" },
  { group: "comercos", label: "Comerços" },
  { group: "moviments", label: "Moviments" },
  { group: "categories", label: "Categories" },
  { group: "etiquetes", label: "Etiquetes" },
  { group: "llocs", label: "Llocs i accions" },
];

export function Results(props: ResultsProps): Html {
  const { code, query, group, results, chips } = props;
  const all = sectionsOf(props);
  const shown = all.filter(
    (section) => section.options.length > 0 && (group === "tot" || section.group === group),
  );
  const total = results.reduce((n, { movements }) => n + movements.total, 0);
  const only = results.length === 1 ? results[0] : undefined;
  const tabs = chips.some(({ kind }) => kind !== "espai") ? [] : tabsOf(all);

  return html`${chips.length === 0 ? "" : Chips(chips)}
    ${tabs.length < 3 ? "" : Tabs({ code, tabs, group })}
    <p class="visualment-ocult" role="status">
      ${shown.length === 0 ? "Cap resultat" : `${movementsWord(total)}. ${shown.map(({ title }) => title).join(", ")}`}
    </p>
    ${
      shown.length === 0
        ? Nothing(props)
        : html`<div class="cerca-cos">
            <div class="cerca-llista" id="cerca-llista" role="listbox" aria-label="Resultats">
              ${Options(shown)}
              ${
                only && total > 0
                  ? html`<a class="cerca-tots" href="${only.href}" data-tots
                      >${total === 1 ? "Mostra'l" : `Mostra els ${total} moviments`} a Moviments</a
                    >`
                  : ""
              }
            </div>
            ${total > 0 ? Summary({ results, total, query }) : ""}
          </div>`
    }` as Html;
}

function Chips(chips: Chip[]): Html {
  const alsoText = chips.find(({ asText }) => asText !== null);
  return html`<div class="cerca-xips">
    ${chips.map(
      (chip) => html`<span class="filter is-set"
        >${chip.label === null ? "" : html`<span class="t-3">${chip.label}</span>`}${chip.value}
        <button
          type="button"
          class="pill-treu"
          data-q="${chip.without}"
          aria-label="Treu el filtre ${chip.value}"
        >
          ${Icon("x", "xs")}
        </button></span
      >`,
    )}
    ${
      alsoText
        ? html`<button
            type="button"
            class="btn btn-ghost btn-sm"
            data-q="${alsoText.asText ?? ""}"
          >
            Cerca «${alsoText.value}» com a text
          </button>`
        : ""
    }
  </div>` as Html;
}

function Tabs(props: { code: string; tabs: GroupTab[]; group: Group }): Html {
  const { code, tabs, group } = props;
  return html`<div class="tabs cerca-grups" role="tablist" aria-label="Grups de resultats">
    ${tabs.map(
      (tab) => html`<button
        type="button"
        role="tab"
        tabindex="-1"
        class="tab${tab.group === group ? " is-active" : ""}"
        aria-selected="${tab.group === group ? "true" : "false"}"
        aria-controls="cerca-llista"
        hx-get="/e/${code}/cerca?grup=${tab.group}"
        hx-include="#cerca-forma"
        hx-target="#cerca-resultats"
      >
        ${tab.label}${tab.count > 0 ? html` <span class="count">${String(tab.count)}</span>` : ""}
      </button>`,
    )}
  </div>` as Html;
}

interface GroupTab {
  group: Group;
  label: string;
  count: number;
}

function tabsOf(sections: Section[]): GroupTab[] {
  return TABS.flatMap((tab): GroupTab[] => {
    const { group, label } = tab;
    if (group === "tot") return [{ group, label, count: 0 }];
    const own = sections.filter((section) => section.group === group);
    const count = own.reduce((n, section) => n + section.count, 0);
    return count === 0 ? [] : [{ group, label, count }];
  });
}

const PER_GROUP = 5;

function sectionsOf(props: ResultsProps): Section[] {
  const { results, group, espais, query } = props;
  const many = results.length > 1;
  const all = <T>(read: (names: NamesFound) => T[]) =>
    results.flatMap(({ espai, names, text }) =>
      names === null ? [] : read(names).map((item) => ({ item, espai, text })),
    );
  /** In every espai, each result says which one it is from. */
  const where = (espai: EspaiResults["espai"], meta: unknown) =>
    many ? html`${dot(espai.color)} ${espai.name} · ${meta}` : meta;

  const movements = results
    .flatMap(({ espai, movements: page, text }) =>
      page.items.map((item) => ({ item, espai, text })),
    )
    .toSorted((a, b) => b.item.bookingDate.localeCompare(a.item.bookingDate));

  const section = (own: Group, title: string, options: Option[], count = options.length) => ({
    group: own,
    title,
    count,
    options: options.slice(0, group === own ? 25 : PER_GROUP),
  });

  return [
    section(
      "comercos",
      "Comerços",
      all((names) => names.merchants).map(({ item, espai, text }) => ({
        lead: html`<span class="av">${initialOf(item.name)}</span>` as Html,
        title: marked(item.name, text),
        meta: where(
          espai,
          `${item.category === null ? "" : `${item.category} · `}${movementsWord(item.count)} aquest any`,
        ),
        amount: item.count === 0 ? null : item.total,
        // The same year it has counted, or all of history when it is empty.
        href: `/e/${espai.code}/moviments?comerc=${item.id}&${
          item.count === 0 ? "periode=tot" : `des=${thisYear()}-01-01`
        }`,
      })),
    ),
    section(
      "categories",
      "Categories",
      all((names) => names.categories).map(({ item, espai, text }) => ({
        lead: icon("grid"),
        title: marked(item.name, text),
        meta: where(
          espai,
          `${item.parent === null ? "" : `${item.parent} · `}${movementsWord(item.count)} aquest mes`,
        ),
        amount: item.count === 0 ? null : item.total,
        href: `/e/${espai.code}/moviments?categoria=${item.id}`,
      })),
    ),
    section(
      "etiquetes",
      "Etiquetes",
      all((names) => names.tags).map(({ item, espai, text }) => ({
        lead: icon("tag"),
        title: marked(item.name, text),
        meta: where(espai, movementsWord(item.count)),
        amount: item.total,
        href: `/e/${espai.code}/moviments?${new URLSearchParams({ etiqueta: item.name, periode: "tot" })}`,
      })),
    ),
    section(
      "moviments",
      "Moviments",
      movements.map(({ item, espai, text }) => movementOption(item, text, espai, where)),
      results.reduce((n, { movements: page }) => n + page.total, 0),
    ),
    section(
      "llocs",
      "Recurrents",
      all((names) => names.series).map(({ item, espai, text }) => ({
        lead: icon("repeat"),
        title: marked(item.name, text),
        meta: where(
          espai,
          item.next === null ? "Recurrent" : `Recurrent · el proper, ${shortDate(item.next)}`,
        ),
        amount: item.amount,
        href: `/e/${espai.code}/previsio/recurrents?serie=${item.id}`,
      })),
    ),
    section(
      "llocs",
      "Avisos",
      all((names) => names.alerts).map(({ item, espai, text }) => ({
        lead: icon("bell"),
        title: marked(item.title, text),
        meta: where(
          espai,
          `${ALERT_STATE[item.status] ?? "Avís"} · ${shortDate(localDateOf(item.at))}`,
        ),
        href: `/e/${espai.code}/avisos#avis-${item.id}`,
      })),
    ),
    section("llocs", "Comptes i targetes", [
      ...all((names) => names.accounts).map(({ item, espai, text }) => ({
        lead: icon("wallet"),
        title: marked(item.name, text),
        meta: where(espai, "Compte"),
        amount: item.balance,
        href: `/e/${espai.code}/moviments?compte=${item.id}`,
      })),
      ...all((names) => names.cards).map(({ item, espai }) => ({
        lead: icon("card"),
        title: `·${item}`,
        meta: where(espai, "Targeta"),
        href: `/e/${espai.code}/moviments?targeta=${item}&periode=tot`,
      })),
    ]),
    section(
      "llocs",
      "Espais",
      espais.map((espai) => ({
        lead: html`<span class="cerca-icona">${dot(espai.color)}</span>` as Html,
        title: marked(espai.name, query.trim()),
        meta: "Canvia d'espai",
        href: `/e/${espai.code}`,
      })),
    ),
    section(
      "llocs",
      "Llocs i accions",
      // The same places in every espai would only repeat themselves.
      (results.find(({ espai }) => espai.code === props.code) ?? results[0])?.places.map(
        placeOption(query.trim()),
      ) ?? [],
    ),
  ];
}

const ALERT_STATE: Partial<Record<AlertStatus, string>> = {
  new: "Avís pendent",
  read: "Avís pendent",
};
const thisYear = () => localDateOf(new Date()).slice(0, 4);

function movementOption(
  item: TransactionView,
  text: string,
  espai: EspaiResults["espai"],
  where: (espai: EspaiResults["espai"], meta: unknown) => unknown,
): Option {
  const title = item.merchantName ?? item.description;
  const has = (value: string) => fold(value).includes(fold(text));
  // Found by something the row does not show: say where.
  const why =
    text === "" || has(title)
      ? ""
      : has(item.notes)
        ? ` · a la nota: ${item.notes}`
        : has(item.description)
          ? ` · al text del banc: ${item.description}`
          : " · al text del banc";
  const month = item.bookingDate.slice(0, 7);
  const period = new URLSearchParams({
    des: `${month}-01`,
    fins: addDays(`${addMonths(month, 1)}-01`, -1),
    moviment: String(item.id),
  });
  return {
    lead: html`<span class="av">${initialOf(title)}</span>` as Html,
    title: marked(title, text),
    meta: where(
      espai,
      `${shortDate(item.bookingDate)} · ${item.last4 ? `·${item.last4}` : (item.accountName ?? "")}${
        item.categoryName ? ` · ${item.categoryName}` : ""
      }${why}`,
    ),
    amount: item.amount,
    href: `/e/${espai.code}/moviments?${period}`,
  };
}

const placeOption =
  (text: string) =>
  (place: Place): Option => ({
    lead: icon(place.icon),
    title: marked(place.label, text),
    meta: place.meta,
    href: place.href,
    theme: place.theme,
  });

function Options(sections: Section[]): Html {
  let index = 0;
  return html`${sections.map(
    (section, at) =>
      html`<div role="group" aria-labelledby="cerca-grup-${at}">
        <h3 class="t-overline cerca-titol" id="cerca-grup-${at}">
          ${section.title}${
            section.group === "moviments"
              ? html` · ${String(section.count)}<span class="t-caption">Els més recents</span>`
              : ""
          }
        </h3>
        ${section.options.map((option) => {
          index += 1;
          return OptionRow(option, index);
        })}
      </div>`,
  )}` as Html;
}

function OptionRow(option: Option, index: number): Html {
  const inside = html`${option.lead}
    <span class="m-body">
      <span class="m-name">${option.title}</span>
      <span class="m-meta">${option.meta}</span>
    </span>
    ${option.amount == null ? "" : Amount(option.amount)}` as Html;
  const own = raw(
    `id="cerca-op-${index}" class="cerca-op" role="option" aria-selected="false" tabindex="-1"`,
  );
  return option.theme
    ? (html`<button
        type="button"
        ${own}
        hx-post="/aparença"
        hx-vals='{"tema":"${option.theme}"}'
        hx-swap="none"
      >
        ${inside}
      </button>` as Html)
    : (html`<a ${own} href="${option.href}">${inside}</a>` as Html);
}

// --- Beside the list -------------------------------------------------------

function Summary(props: { results: EspaiResults[]; total: number; query: string }): Html {
  const { results, total } = props;
  const found = results.filter(({ movements }) => movements.total > 0);
  const sum = found.reduce(
    (all, { movements }) => all.plus(money(movements.totalAmount)),
    money(0),
  );
  const average = toMoneyString(sum.dividedBy(total));
  const withTransfers = found.some((result) => result.withTransfers);

  return html`<section class="cerca-costat" aria-label="Resum d'aquesta cerca">
    <h3 class="t-overline">Resum d'aquesta cerca</h3>
    <p class="t-kpi-sm">${Amount(toMoneyString(sum))}</p>
    <p class="t-small t-2">
      ${movementsWord(total)}${
        total > 1 ? html` · uns ${balance(money(average).abs().toFixed(2))} de mitjana` : ""
      }
    </p>
    <p class="t-caption">
      ${
        withTransfers
          ? "Inclou els traspassos entre els teus comptes."
          : "Sense els traspassos entre els teus comptes."
      }
    </p>
    ${
      found.length > 1
        ? html`<ul class="llista-neta cerca-espais">
            ${found.map(
              ({ espai, movements, href }) => html`<li>
                <a href="${href}"
                  >${dot(espai.color)}<span>${espai.name} · ${movementsWord(movements.total)}</span>
                  ${Amount(movements.totalAmount)}</a
                >
              </li>`,
            )}
          </ul>`
        : ""
    }
  </section>` as Html;
}

function Nothing(props: ResultsProps): Html {
  const { query, chips, results, everywhere, hasOthers } = props;
  const where = results.length === 1 ? ` a ${results[0]?.espai.name}` : "";
  return html`<div class="cerca-res">
    <p class="t-h3">Cap resultat per «${query.trim()}»${where}</p>
    <div class="toolbar">
      ${
        !everywhere && hasOthers
          ? html`<button type="button" class="btn btn-sm" data-tots-espais>
              Cerca a tots els espais
            </button>`
          : ""
      }
      ${chips.map(
        (
          chip,
        ) => html`<button type="button" class="btn btn-ghost btn-sm" data-q="${chip.without}">
          Treu «${chip.value}»
        </button>`,
      )}
    </div>
  </div>` as Html;
}
