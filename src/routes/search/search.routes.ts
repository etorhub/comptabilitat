/**
 * Cerca: one address that answers with the list, as HTML.
 *
 * Each espai is searched with its own names and its own permissions, and only
 * the ones the person can open are ever looked at.
 */

import { Hono, type Context } from "hono";

import { roleAtLeast, type Ledger, type LedgerRole } from "../../db/schema/index.ts";
import { fragment } from "../../lib/http.ts";
import { money, toMoneyString } from "../../lib/money.ts";
import { todayLocal } from "../../lib/time.ts";
import { currentUser } from "../../middleware/session.ts";
import { currentRole, currentWorkspace, myWorkspaces } from "../../middleware/workspace.ts";
import { parseQuery, targetEspai, type Chip } from "../../services/search-query.ts";
import { byName, searchNames, searchVocabulary } from "../../services/search.ts";
import { listTransactions } from "../../services/transactions.ts";
import {
  listFilters,
  transactionFiltersSchema,
  transactionFiltersToQuery,
} from "../transactions/transactions.schema.ts";
import { Results, Start, type EspaiResults } from "./search.fragment.ts";
import { places } from "./search.places.ts";
import { searchSchema, type Group } from "./search.schema.ts";

export const searchRoutes = new Hono();

const IN_ALL = 5;
const IN_GROUP = 25;

type Espai = Pick<Ledger, "id" | "code" | "name" | "color" | "savingsEnabled" | "kind"> & {
  role: LedgerRole;
};

async function searchEspai(
  espai: Espai,
  query: string,
  options: { group: Group; today: string; isAdmin: boolean },
): Promise<EspaiResults> {
  const { group, today, isAdmin } = options;
  const vocabulary = await searchVocabulary(espai.id);
  const parsed = parseQuery(query, vocabulary, today);
  const many = (name: Group) => (group === name ? IN_GROUP : IN_ALL);

  const params: Record<string, string | string[]> = {};
  for (const [key, value] of parsed.params) {
    // The two that the page reads as repeated ones.
    if (key === "tipus") params.type = [value];
    else if (key === "targeta") params.card = [value];
    else params[key] = value;
  }
  const filters = transactionFiltersSchema.parse(params);
  const [movements, names] = await Promise.all([
    listTransactions(espai.id, {
      ...listFilters(filters, today),
      limit: many("moviments"),
      offset: 0,
    }),
    parsed.chips.length > 0 || parsed.text === ""
      ? null
      : searchNames(espai.id, parsed.text, { limit: IN_GROUP, today }),
  ]);

  return {
    espai,
    chips: parsed.chips,
    text: parsed.text,
    movements,
    average: toMoneyString(
      movements.total === 0 ? 0 : money(movements.totalAmount).dividedBy(movements.total),
    ),
    href: `/e/${espai.code}/moviments${transactionFiltersToQuery(filters)}`,
    withTransfers: filters.traspassos,
    names,
    places:
      parsed.chips.length > 0
        ? []
        : byName(
            places({
              ...espai,
              isAdmin,
              canConfigure: roleAtLeast(espai.role, "admin"),
              today,
            }),
            parsed.text,
            ({ label, words }) => [label, ...words],
          ),
  };
}

/** A word can be a category in one espai and text in another. */
const mostChips = (results: EspaiResults[]): Chip[] =>
  results.reduce<Chip[]>((most, { chips }) => (chips.length > most.length ? chips : most), []);

searchRoutes.get("/", async (c: Context) => {
  const { q, grup, abast } = searchSchema.parse(c.req.query());
  const workspace = currentWorkspace(c);
  const user = currentUser(c);
  const today = todayLocal();
  const mine = await myWorkspaces(user.id);

  if (q.trim() === "") {
    const { categories, tags } = await searchVocabulary(workspace.id);
    return fragment(
      c,
      Start({
        category: categories.findLast(({ name }) => !name.includes(" "))?.name,
        tag: tags[0],
        other: mine.find(({ id }) => id !== workspace.id)?.name,
        places: places({
          ...workspace,
          isAdmin: user.isAdmin,
          canConfigure: roleAtLeast(currentRole(c), "admin"),
          today,
        }).slice(0, 4),
      }),
    );
  }

  const target = targetEspai(q, mine);
  const query = target?.chip.without ?? q;
  const scope: Espai[] = target
    ? [target.espai]
    : abast
      ? mine
      : [{ ...workspace, role: currentRole(c) }];
  const results = await Promise.all(
    scope.map((espai) =>
      searchEspai(espai, query, { group: grup, today, isAdmin: user.isAdmin }),
    ),
  );
  // Removing a chip gives back a query without «a pardals»: put it back.
  const prefix = target ? ` a ${target.espai.name}` : "";
  const chips: Chip[] = [
    ...mostChips(results).map((chip) => ({
      ...chip,
      without: `${chip.without}${prefix}`.trim(),
      asText: chip.asText === null ? null : `${chip.asText}${prefix}`,
    })),
    ...(target ? [target.chip] : []),
  ];

  return fragment(
    c,
    Results({
      code: workspace.code,
      query: q,
      group: grup,
      chips,
      results,
      espais: target ? [] : byName(mine, q, ({ name }) => [name]),
      everywhere: abast || target !== null,
      hasOthers: mine.length > 1,
    }),
  );
});
