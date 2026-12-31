/**
 * Estalvi: the open month, a closed one, and the choice of a goal.
 */

import { html } from "hono/html";

import { Stamp, StampSlot } from "../../components/stamps.ts";
import { Amount, Button, EmptyState, Icon, PageHead, StatusPill } from "../../components/ui.ts";
import {
  balance,
  inMonth,
  money as signed,
  ofMonth,
  onDay,
  rounded,
} from "../../lib/format.ts";
import type { Html } from "../../lib/html.ts";
import { money, toMoneyString, type MoneyString } from "../../lib/money.ts";
import { formatMonth } from "../../lib/time.ts";
import {
  informesSaving,
  type ClosedMonth,
  type Difference,
  type GoalMonth,
  type MonthSaving,
  type OpenMonth,
  type SavingsBook,
} from "../../services/savings.ts";
import { closingDay } from "../../services/savings-rules.ts";
import {
  capitalized,
  Challenges,
  challengeText,
  Dot,
  GoalPicker,
  named,
  SavingsChart,
  type ChallengesProps,
  type GoalPickerProps,
} from "./savings.fragment.ts";

interface PageProps {
  code: string;
  canEdit: boolean;
}

const months = (count: number) => (count === 1 ? "1 mes" : `${count} mesos`);
const first = (month: string) => `${month}-01`;
const minus = (value: MoneyString) => toMoneyString(money(value).negated());
const isWhole = (value: MoneyString) => !money(value).toDecimalPlaces(0).isZero();

// --- Shared by the open and the closed month --------------------------------

function MonthHead(
  { code, canEdit }: PageProps,
  view: { goalMonth: GoalMonth; previous: string | null; next: string | null },
): Html {
  const base = `/e/${code}/estalvi`;
  const step = (month: string | null, icon: "chev-left" | "chev-right", label: string) =>
    month === null
      ? Button({ icon, ariaLabel: label, disabled: true })
      : Button({ icon, ariaLabel: label, href: `${base}?mes=${month}` });

  return PageHead({
    title: "Estalvi",
    actions: html`<div class="estalvi-mes">
        ${step(view.previous, "chev-left", "Mes anterior")}
        <span class="t-h3">${capitalized(formatMonth(view.goalMonth.month))}</span>
        ${step(view.next, "chev-right", "Mes següent")}
      </div>
      ${
        canEdit
          ? html`<a class="btn" href="${base}/objectiu" aria-label="Canvia l'objectiu">
              ${Icon("edit", "sm")}<span class="nomes-gran">Canvia l'objectiu</span>
            </a>`
          : ""
      }`,
  });
}

function BookPlace(code: string, row: SavingsBook["months"][number], pressed: boolean): Html {
  const { month, goalMonth } = row;
  if (goalMonth === null) return StampSlot({ month });
  const { standing, stamped, saved, challengesMet } = goalMonth;
  if (standing === null) return StampSlot({ month, label: "en joc", ghost: true });

  const drawing = stamped
    ? Stamp({ month, saved, challengesMet, pressed })
    : standing.state === "achieved"
      ? StampSlot({ month, label: "per posar", ghost: true })
      : StampSlot({
          month,
          label: rounded(saved),
          detail: standing.state === "joker" ? "comodí" : "sense segell",
        });
  return html`<a href="/e/${code}/estalvi?mes=${month}">${drawing}</a>` as Html;
}

function Book(code: string, book: SavingsBook, pressed?: string): Html {
  const { stamps, saved, covers, year } = book;
  const worth =
    covers > 0
      ? html`<span class="nomes-gran">
          estalviats: ${covers === 1 ? "cobririen 1 mes" : `cobririen ${covers} mesos`} de despeses
        </span>`
      : "";

  return html`<section class="card">
    <div class="card-head">
      <h2 class="t-h2">La llibreta del ${year}</h2>
      <span class="t-small t-muted num">
        ${stamps === 1 ? "1 segell" : `${stamps} segells`} · ${rounded(saved)} ${worth}
      </span>
    </div>
    <div class="card-pad llibreta">
      <ol>
        ${book.months.map(
          (row) => html`<li>${BookPlace(code, row, row.month === pressed)}</li>`,
        )}
      </ol>
      <p class="t-caption">
        <span aria-hidden="true">◆</span> Cada rombe és un repte complert aquell mes. Un segell
        posat no es treu mai.
      </p>
    </div>
  </section>` as Html;
}

const Lead = (lead: unknown, sub: unknown): Html =>
  html`<div class="previsio-resposta estalvi-resposta">
    <p>${lead}</p>
    <p class="page-sub">${sub}</p>
  </div>` as Html;

// --- The open month --------------------------------------------------------

/** Also what the Resum of a personal espai opens with. */
export function openLead(view: OpenMonth): Html {
  const { goalMonth, projection, daily } = view;
  const { month, saved, goal } = goalMonth;
  const name = named(month);
  if (projection === null) {
    return Lead(
      `${capitalized(name)} es tanca ${onDay(closingDay(month))}.`,
      `Fins llavors encara hi poden entrar moviments. De moment has estalviat ${rounded(saved)} d'un objectiu de ${rounded(goal)}.`,
    );
  }

  const { expected, gap, margin, perDay } = projection;
  const distance = rounded(money(gap).abs());
  const against = !isWhole(gap)
    ? "just a l'objectiu"
    : `${distance} per ${money(gap).isNegative() ? "sota" : "sobre"} de l'objectiu`;
  const lead = money(expected).isNegative()
    ? `Al ritme d'ara, ${inMonth(first(month))} gastaràs uns ${rounded(money(expected).abs())} més del que entra.`
    : money(gap).isNegative()
      ? `Al ritme d'ara acabaràs ${name} amb uns ${rounded(expected)} estalviats, ${against}.`
      : `Acabaràs ${name} amb uns ${rounded(expected)} estalviats, ${against}.`;
  const usual = ` El teu ritme habitual és d'uns ${rounded(daily)}.`;
  const sub = !money(margin).isPositive()
    ? `Per arribar a l'objectiu caldria que entressin ${rounded(money(margin).abs())} més.`
    : perDay === null
      ? `Avui encara pots gastar ${rounded(margin)} i hi arribes.`
      : `Fins a final de mes pots gastar uns ${rounded(perDay)} al dia i encara hi arribes.${usual}`;
  return Lead(lead, sub);
}

function Figure(label: string, value: unknown, sub: string): Html {
  return html`<div class="kpi">
    <span class="kpi-label">${label}</span>
    <span class="t-kpi-sm">${value}</span>
    <span class="kpi-sub">${sub}</span>
  </div>` as Html;
}

function Figures(view: OpenMonth): Html {
  const { goalMonth, previousGoal, projection, daysLeft, standing, jokerSpent } = view;
  const { month, goal, saved } = goalMonth;
  const streak = standing?.streak ?? 0;
  const joker = jokerSpent
    ? `Comodí gastat ${inMonth(first(jokerSpent))}`
    : `Et queda el comodí del ${month.slice(0, 4)}`;

  return html`<section class="card previsio-xifres" aria-label="Xifres clau">
    ${Figure(
      "Objectiu del mes",
      balance(goal),
      previousGoal === null
        ? "El primer"
        : previousGoal === goal
          ? "El mateix que el mes passat"
          : `El mes passat, ${rounded(previousGoal)}`,
    )}
    ${Figure(
      "Estalviat fins avui",
      balance(saved),
      projection === null
        ? "El mes ja s'ha acabat"
        : daysLeft === 0
          ? "Avui és l'últim dia"
          : daysLeft === 1
            ? "Falta 1 dia"
            : `Falten ${daysLeft} dies`,
    )}
    ${Figure(
      "Marge per gastar",
      projection === null
        ? "—"
        : balance(money(projection.margin).isNegative() ? "0.00" : projection.margin),
      projection === null ? "Pendent de tancar" : "Comptant els rebuts que falten",
    )}
    ${Figure(
      "Ratxa",
      months(streak),
      streak > 0 && streak === standing?.best ? `El teu rècord. ${joker}` : joker,
    )}
  </section>` as Html;
}

const CalcLine = (label: string, amount: Html, total = false): Html =>
  html`<div class="previsio-compte${total ? " is-total" : ""}"><span>${label}</span>${amount}</div>` as Html;

/** Why Informes shows another figure, when it does. */
function informesNote(saving: MonthSaving): string {
  const other = informesSaving(saving);
  if (other === saving.saved) return "";
  const why = [
    money(saving.transfers).isZero() ? "" : "no compta els traspassos amb altres espais",
    money(saving.invested).isZero() ? "" : "compta el que inverteixes com a despesa",
  ].filter(Boolean);
  return `A Informes hi veuràs ${rounded(other)}, perquè ${why.join(" i ")}.`;
}

function Calculation({
  saving,
  projection,
  daily,
  upcoming,
  daysLeft,
  goalMonth,
}: OpenMonth): Html {
  const spending = toMoneyString(money(daily).times(daysLeft).negated());
  return html`<aside class="card card-pad previsio-calcul">
    <h2 class="t-h3">Com es calcula</h2>
    ${CalcLine("Ha entrat", Amount(saving.income))}
    ${CalcLine("Rebuts fixos", Amount(minus(saving.fixed)))}
    ${CalcLine("Altres despeses", Amount(minus(saving.variable)))}
    ${CalcLine("Traspassos amb altres espais", Amount(saving.transfers))}
    <hr class="divider" />
    ${CalcLine("Estalviat fins avui", Amount(saving.saved, "balance"), true)}
    ${
      projection === null
        ? ""
        : html`${
            money(upcoming).isZero()
              ? ""
              : CalcLine("Rebuts i ingressos que falten", Amount(upcoming))
          }
          ${CalcLine(
            `Despesa habitual, ${daysLeft === 1 ? "1 dia" : `${daysLeft} dies`}`,
            Amount(spending, "estimate"),
          )}
          ${CalcLine(`Final ${ofMonth(first(goalMonth.month))}`, Amount(projection.expected, "estimate"), true)}`
    }
    <p class="t-caption">
      Els diners que envies a un altre espai no compten com a estalvi d'aquest. Moure'ls entre
      comptes del mateix espai no canvia res, i el que inverteixes compta com a estalvi.
      ${informesNote(saving)}
    </p>
  </aside>` as Html;
}

export interface OpenMonthProps extends PageProps {
  view: OpenMonth;
  categories: ChallengesProps["categories"];
}

export function OpenMonthPage(props: OpenMonthProps): Html {
  const { code, canEdit, view, categories } = props;
  const { pendingStamp, board } = view;

  return html`<div id="estalvi" class="previsio estalvi">
    ${MonthHead(props, view)}
    ${
      pendingStamp && canEdit
        ? html`<a class="notice is-info estalvi-pendent" href="/e/${code}/estalvi?mes=${pendingStamp}">
            ${Icon("check", "sm")}
            <span>${capitalized(named(pendingStamp))}, aconseguit. <strong>Posa el segell</strong></span>
            ${Icon("chev-right", "sm")}
          </a>`
        : ""
    }
    ${openLead(view)} ${Figures(view)}
    ${
      view.points.length === 0
        ? ""
        : html`<div class="estalvi-fila">
            <section class="card">
              <div class="card-head"><h2 class="t-h2">Com va el mes</h2></div>
              <div class="card-pad">${SavingsChart(view)}</div>
            </section>
            ${Calculation(view)}
          </div>`
    }
    <div class="estalvi-fila estalvi-baix">
      ${Book(code, view.book)}
      ${board ? Challenges({ code, board, canEdit, categories }) : ""}
    </div>
  </div>` as Html;
}

// --- A closed month --------------------------------------------------------

function ChallengeResults(challenges: ClosedMonth["challenges"]): Html {
  return html`<ul class="reptes-resultat">
    ${challenges.map(
      (row) => html`<li>
        <span class="t-body">${challengeText(row)}</span>
        <span class="amt t-small">${balance(row.spent)}</span>
        ${
          row.met
            ? StatusPill({ tone: "ok", icon: "check", label: "Complert" })
            : StatusPill({ tone: "neutral", label: "No complert" })
        }
      </li>`,
    )}
  </ul>` as Html;
}

function streakText({ standing }: ClosedMonth): string {
  const { streak, best, heldBy } = standing;
  const record = streak > 1 && streak === best ? " És la més llarga que has fet." : "";
  if (streak === 1 && !heldBy) return "És el primer mes de la ratxa.";
  const thanks = heldBy ? `, gràcies al comodí que vas gastar ${inMonth(first(heldBy))}` : "";
  return streak === 1
    ? `La ratxa és d'1 mes${thanks}.`
    : `Ja són ${months(streak)} aconseguits sense trencar la ratxa${thanks}.${record}`;
}

function AchievedHero({ code, canEdit, view, pressed }: ClosedMonthProps): Html {
  const { goalMonth, upNext, challenges } = view;
  const { month, saved, goal, stamped, challengesMet } = goalMonth;
  const over = toMoneyString(money(saved).minus(money(goal)));

  return html`<section class="card segell-gran">
    <div class="segell-taula">
      ${Stamp({ month, saved, challengesMet, pressed: pressed && stamped })}
    </div>
    <div class="segell-text">
      <div class="previsio-resposta estalvi-resposta">
        <p>
          ${capitalized(named(month))}, aconseguit: ${rounded(saved)} estalviats${
            money(over).gte(1) ? `, ${rounded(over)} més que l'objectiu` : ""
          }.
        </p>
        <p class="page-sub">${streakText(view)}</p>
      </div>
      ${challenges.length > 0 ? ChallengeResults(challenges) : ""}
      <div class="toolbar">
        ${
          stamped
            ? html`${StatusPill({ tone: "ok", icon: "check", label: "Segell posat" })}
              ${Button({
                label: `Ves a ${named(upNext.month)}`,
                size: "lg",
                href: `/e/${code}/estalvi`,
              })}`
            : canEdit
              ? html`<form
                    hx-post="/e/${code}/estalvi/segell"
                    hx-target="#estalvi"
                    hx-swap="outerHTML"
                    hx-disabled-elt="find button"
                  >
                    <input type="hidden" name="mes" value="${month}" />
                    ${Button({
                      label: "Posa el segell a la llibreta",
                      variant: "primary",
                      size: "lg",
                      type: "submit",
                    })}
                  </form>
                  <span class="t-caption">Si no el poses, s'hi posarà sol.</span>`
              : ""
        }
      </div>
    </div>
  </section>` as Html;
}

/** What explains the most of what was missing, if one thing does. */
function cause(view: ClosedMonth): string {
  const [worst] = view.differences;
  const missing = money(view.goalMonth.goal).minus(money(view.goalMonth.saved));
  if (!worst || money(worst.effect).negated().lt(missing.times(0.5))) return "";
  if (worst.kind === "income") return ", sobretot perquè hi ha entrat menys del normal";
  if (worst.kind === "transfers") return ", sobretot pels diners enviats a altres espais";
  const almostAll = money(worst.effect).negated().gte(missing.times(0.8));
  return `, ${almostAll ? "gairebé tot" : "sobretot"} per ${worst.name}`;
}

function missedLead(view: ClosedMonth): Html {
  const { goalMonth, standing, book } = view;
  const { month, saved, goal } = goalMonth;
  const missing = money(goal).minus(money(saved));
  const kept = book.stamps > 0 ? " Els segells es queden a la llibreta." : "";
  const streak =
    standing.state === "joker"
      ? standing.streak > 0
        ? ` La ratxa aguanta en ${months(standing.streak)}: has gastat el comodí del ${month.slice(0, 4)}.`
        : ` Has gastat el comodí del ${month.slice(0, 4)}.`
      : ` La ratxa torna a començar. El teu rècord és de ${months(standing.best)}.${kept}`;
  const result = money(saved).isNegative()
    ? `Has gastat ${rounded(money(saved).abs())} més del que ha entrat, i l'objectiu era estalviar ${rounded(goal)}.`
    : `Has estalviat ${rounded(saved)} de ${rounded(goal)}.`;
  return Lead(
    `${capitalized(named(month))} s'ha quedat a ${rounded(missing)} de l'objectiu${cause(view)}.`,
    result + streak,
  );
}

function DifferencesTable(code: string, month: string, rows: Difference[]): Html {
  // Spending more shows as more, although it takes from the saving.
  const change = (row: Difference) =>
    row.kind === "category" ? minus(row.effect) : row.effect;
  const lastDay = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0))
    .toISOString()
    .slice(0, 10);

  return html`<section class="card">
    <div class="card-head">
      <h2 class="t-h2">Què ha estat diferent</h2>
      <a class="btn btn-ghost btn-sm" href="/e/${code}/moviments?des=${first(month)}&fins=${lastDay}">
        Mira els moviments
      </a>
    </div>
    ${
      rows.length === 0
        ? html`<p class="card-pad t-caption">No hi ha mesos anteriors per comparar.</p>`
        : html`<div class="tbl-wrap">
            <table class="tbl">
              <thead>
                <tr>
                  <th scope="col">Concepte</th>
                  <th scope="col" class="r">${capitalized(named(month))}</th>
                  <th scope="col" class="r nomes-gran">Un mes normal</th>
                  <th scope="col" class="r">Diferència</th>
                </tr>
              </thead>
              <tbody>
                ${rows.slice(0, 3).map(
                  (row) => html`<tr>
                    <td>
                      <span class="repte-nom">${row.color === null ? "" : Dot(row.color)}${row.name}</span>
                    </td>
                    <td class="r num">${balance(row.amount)}</td>
                    <td class="r num t-muted nomes-gran">${rounded(row.usual)}</td>
                    <td class="r num">${signed(money(change(row)).toDecimalPlaces(0)).replace(",00", "")}</td>
                  </tr>`,
                )}
              </tbody>
            </table>
          </div>`
    }
  </section>` as Html;
}

function UpNext({ code, canEdit, view }: ClosedMonthProps): Html {
  const { upNext, standing, recentAverage, goalMonth } = view;
  const missed = standing.state !== "achieved";
  const fair = money(recentAverage).gte(money(upNext.goal).times(0.9));
  const year = Number(goalMonth.month.slice(0, 4));

  return html`<section class="card">
    <div class="card-head"><h2 class="t-h2">${capitalized(named(upNext.month))}</h2></div>
    <div class="card-pad estalvi-seguent">
      <p class="t-body t-2">
        ${
          missed
            ? `Els últims mesos has estalviat ${rounded(recentAverage)} de mitjana. ${
                fair
                  ? `L'objectiu de ${rounded(upNext.goal)} encara té sentit.`
                  : `L'objectiu de ${rounded(upNext.goal)} queda lluny: potser et convé abaixar-lo.`
              }`
            : "L'objectiu i els reptes continuen. No has de fer res."
        }
      </p>
      ${CalcLine("Objectiu", Amount(upNext.goal, "balance"))}
      ${upNext.challenges.map((row) =>
        CalcLine(
          row.name,
          html`<span class="amt">menys de ${rounded(row.limit)}</span>` as Html,
        ),
      )}
      ${
        canEdit
          ? html`<div class="toolbar">
              ${Button({
                label: missed ? `Mantén ${rounded(upNext.goal)}` : "Canvia els reptes",
                size: "sm",
                variant: missed && fair ? "primary" : undefined,
                href: `/e/${code}/estalvi${missed ? "" : "#reptes"}`,
              })}
              ${Button({
                label: "Canvia l'objectiu",
                size: "sm",
                variant: missed && !fair ? "primary" : missed ? undefined : "ghost",
                href: `/e/${code}/estalvi/objectiu`,
              })}
            </div>`
          : ""
      }
      ${
        missed && upNext.month.startsWith(String(year))
          ? html`<p class="t-caption">Al gener tornaràs a tenir un comodí.</p>`
          : ""
      }
    </div>
  </section>` as Html;
}

export interface ClosedMonthProps extends PageProps {
  view: ClosedMonth;
  /** The stamp has just been put. */
  pressed?: boolean;
}

export function ClosedMonthPage(props: ClosedMonthProps): Html {
  const { code, view, pressed = false } = props;
  const { month } = view.goalMonth;

  return html`<div id="estalvi" class="previsio estalvi">
    ${MonthHead(props, view)}
    ${
      view.standing.state === "achieved"
        ? html`${AchievedHero(props)}
            <div class="estalvi-fila estalvi-baix">
              ${Book(code, view.book, pressed ? month : undefined)} ${UpNext(props)}
            </div>`
        : html`${missedLead(view)}
            <div class="estalvi-fila estalvi-baix">
              ${DifferencesTable(code, month, view.differences)} ${UpNext(props)}
            </div>
            <div class="estalvi-fila estalvi-baix">
              ${Book(code, view.book)}
              ${
                view.challenges.length > 0
                  ? html`<section class="card">
                      <div class="card-head"><h2 class="t-h2">Reptes ${ofMonth(first(month))}</h2></div>
                      <div class="card-pad">${ChallengeResults(view.challenges)}</div>
                    </section>`
                  : ""
              }
            </div>`
    }
  </div>` as Html;
}

// --- The goal --------------------------------------------------------------

export function GoalPage(props: GoalPickerProps): Html {
  const { choice } = props;
  const { average, history } = choice;
  const lead =
    history.length === 0
      ? "Quant vols estalviar cada mes?"
      : money(average).isNegative()
        ? `De mitjana gastes ${rounded(money(average).abs())} al mes més del que entra. Quant vols estalviar?`
        : `De mitjana et queden ${rounded(average)} al mes. Quant vols estalviar?`;

  return html`<div class="previsio estalvi">
    ${PageHead({ title: "Estalvi" })}
    ${Lead(
      lead,
      "Tria un punt de partida o escriu la teva xifra. La pots canviar quan vulguis, i els mesos ja tancats no es toquen.",
    )}
    ${GoalPicker(props)}
  </div>` as Html;
}

/** For who can look and there is nothing yet to look at. */
export function NoGoalPage(): Html {
  return html`<div class="previsio estalvi">
    ${PageHead({ title: "Estalvi" })}
    <section class="card">
      ${EmptyState({
        title: "Encara no hi ha cap objectiu",
        body: "Quan algú que pugui classificar en aquest espai en posi un, el veuràs aquí.",
      })}
    </section>
  </div>` as Html;
}
