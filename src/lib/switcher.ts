/**
 * What the espai switcher says under the name: the account, and the balance.
 *
 * One account is named. Several become a count, because the closed control
 * has room for one line. Amounts are summed as `Decimal`; a missing balance
 * is left out rather than treated as zero that was never reported.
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
