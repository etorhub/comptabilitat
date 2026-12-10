// Money and date formatting: one place for the rules in DESIGN-SYSTEM.md.
// Unit-test these against your runtime's ICU: Intl output differs slightly
// between engines and ICU versions (grouping of 4-digit numbers, minus sign).

const MINUS = '−';

const eurSigned = new Intl.NumberFormat('ca-ES', {
  style: 'currency',
  currency: 'EUR',
  signDisplay: 'exceptZero', // +2.150,00 € / −13,72 € / 0,00 €
  useGrouping: 'always', // ca-ES would otherwise print 2150,00 € (no separator under 10.000)
});

const eurPlain = new Intl.NumberFormat('ca-ES', {
  style: 'currency',
  currency: 'EUR',
  useGrouping: 'always',
});

const eurEstimate = new Intl.NumberFormat('ca-ES', {
  maximumFractionDigits: 0,
  useGrouping: 'always',
});

/** −13,72 € · +2.150,00 € · 0,00 € (lists, rows, totals). */
export const money = (v: number) => eurSigned.format(v).replace(/-/g, MINUS);

/** 2.840,15 € without a sign (balances). */
export const balance = (v: number) => eurPlain.format(v).replace(/-/g, MINUS);

/** ≈ 2.390 € (forecast figures). */
export const estimate = (v: number) => `≈ ${eurEstimate.format(v).replace(/-/g, MINUS)} €`;

/** CSS class for an amount: income green, zero muted, expense ink. */
export const amountClass = (v: number) => (v > 0 ? 'amt pos' : v === 0 ? 'amt zero' : 'amt');

// Dates. Intl gives "10 de des."; the mockups drop the "de" in dense lists.
// Pick one and keep it everywhere.
const dayShort = new Intl.DateTimeFormat('ca-ES', { day: 'numeric', month: 'short' });
const dayLong = new Intl.DateTimeFormat('ca-ES', { weekday: 'long', day: 'numeric', month: 'long' });
const monthTick = new Intl.DateTimeFormat('ca-ES', { month: 'short' });

/** 10 des. (lists and tables). */
export const shortDate = (d: Date) => dayShort.format(d).replace(/ de /, ' ');

/** Dijous, 10 de desembre (day headers). */
export const dayHeader = (d: Date) => {
  const s = dayLong.format(d);
  return s.charAt(0).toUpperCase() + s.slice(1);
};

/** des. (chart ticks). */
export const tick = (d: Date) => monthTick.format(d);

/** avui · ahir · fa 3 dies (alerts and activity). */
export const relative = (d: Date, now = new Date()) => {
  const days = Math.round((startOfDay(now).getTime() - startOfDay(d).getTime()) / 86_400_000);
  if (days <= 0) return 'avui';
  if (days === 1) return 'ahir';
  if (days < 7) return `fa ${days} dies`;
  return shortDate(d);
};

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
