/**
 * The balance under an espai's name in the switcher.
 *
 * The switcher draws only the summed total. One account's name is still
 * recorded; several leave it empty. Amounts are summed as `Decimal`. A
 * missing balance is left out rather than treated as zero that was never
 * reported.
 */

import { money, toMoneyString, type MoneyString } from "./money.ts";

export interface SwitcherFacts {
  accountName: string | null;
  accountCount: number;
  total: MoneyString | null;
}

export interface SwitcherAccount {
  name: string;
  /** Null when the bank has not reported a balance for this account. */
  amount: MoneyString | null;
}

export function summariseSwitcher(accounts: SwitcherAccount[]): SwitcherFacts {
  if (accounts.length === 0) {
    return { accountName: null, accountCount: 0, total: null };
  }

  let total = money(0);
  let any = false;
  for (const account of accounts) {
    if (account.amount === null) continue;
    total = total.plus(money(account.amount));
    any = true;
  }

  const only = accounts.length === 1 ? accounts[0] : undefined;
  return {
    accountName: only ? only.name.trim() || null : null,
    accountCount: accounts.length,
    total: any ? toMoneyString(total) : null,
  };
}
