/**
 * Which charges are of which recurrent, when one merchant charges several things.
 *
 * A series follows every charge of its category, merchant and direction. One
 * that is followed by amount carries a mark at the end of its signature, and
 * takes only the charges that look like the ones it already has. What nobody
 * takes stays in the group, as it did before.
 *
 * It reads no database.
 */

import { Decimal, money, type MoneyString } from "../lib/money.ts";
import { daysBetween } from "../lib/time.ts";

const MARK = "|#";
/** Up to this share away, two charges are the same bill. */
const SHARE = new Decimal("0.20");
const AT_LEAST = new Decimal("1.00");

/** `own` only has to be unique in the group: what follows the mark is never read. */
export const signatureByAmount = (group: string, own: string) => `${group}${MARK}${own}`;
export const isByAmount = (signature: string) => signature.includes(MARK);
/** The signature of the whole group: category, counterparty and direction. */
export const groupOf = (signature: string) => signature.split(MARK)[0] ?? signature;

export interface Charged {
  id: number;
  bookingDate: string;
  amount: MoneyString;
}

export interface Claimant<K> {
  key: K;
  expected: MoneyString;
  /** The ones it already has, in any order. They stay. */
  charges: Charged[];
}

/** How far apart two amounts are, or null when they are not the same bill. */
function distance(amount: MoneyString, reference: MoneyString): Decimal | null {
  const apart = money(amount).minus(money(reference)).abs();
  const margin = Decimal.max(money(reference).abs().times(SHARE), AT_LEAST);
  return apart.lte(margin) ? apart : null;
}

export const sameBill = (a: MoneyString, b: MoneyString) => distance(a, b) !== null;

/**
 * Shares the charges of a group out. Each one is compared with the nearest in
 * time of every claimant, so that a price that goes up little by little is
 * still followed, and goes to the closest amount. A new one can also match the
 * expected amount, which somebody may have changed ahead of a rise.
 */
export function claim<T extends Charged, K>(
  items: T[],
  claimants: Claimant<K>[],
): { taken: Map<K, T[]>; rest: T[] } {
  const owners = new Map<number, K>();
  const state = claimants.map(({ key, expected, charges }) => {
    for (const { id } of charges) if (!owners.has(id)) owners.set(id, key);
    const latest = charges.reduce((day, c) => (c.bookingDate > day ? c.bookingDate : day), "");
    return { key, expected, latest, known: [...charges] };
  });

  // From what is known outwards: back in time first, then forward.
  const pivot = state
    .map(({ latest }) => latest)
    .filter((day) => day !== "")
    .reduce((day, other) => (other < day ? other : day), "9999-12-31");
  const loose = items
    .filter(({ id }) => !owners.has(id))
    .toSorted((a, b) => a.bookingDate.localeCompare(b.bookingDate) || a.id - b.id);
  const order = [
    ...loose.filter(({ bookingDate }) => bookingDate <= pivot).toReversed(),
    ...loose.filter(({ bookingDate }) => bookingDate > pivot),
  ];

  for (const item of order) {
    let best: { own: (typeof state)[number]; apart: Decimal } | null = null;
    for (const own of state) {
      const near = nearestInTime(own.known, item.bookingDate);
      const references = near === null ? [own.expected] : [near.amount];
      if (near !== null && item.bookingDate > own.latest) references.push(own.expected);
      for (const reference of references) {
        const apart = distance(item.amount, reference);
        if (apart !== null && (best === null || apart.lt(best.apart))) best = { own, apart };
      }
    }
    if (best === null) continue;
    owners.set(item.id, best.own.key);
    best.own.known.push(item);
  }

  const taken = new Map<K, T[]>(claimants.map(({ key }) => [key, []]));
  const rest: T[] = [];
  for (const item of items) {
    const owner = owners.get(item.id);
    if (owner === undefined) rest.push(item);
    else taken.get(owner)?.push(item);
  }
  return { taken, rest };
}

function nearestInTime(charges: Charged[], day: string): Charged | null {
  let best: { charge: Charged; days: number } | null = null;
  for (const charge of charges) {
    const days = Math.abs(daysBetween(charge.bookingDate, day));
    if (best === null || days < best.days) best = { charge, days };
  }
  return best?.charge ?? null;
}
