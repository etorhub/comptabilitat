/**
 * The stored colour of a category, as something that also reads in dark mode.
 *
 * Categories keep a hex value in the database. The ones the seed creates have a
 * design token with a light and a dark value, so they are painted with it. A
 * colour somebody picked by hand has no token and is painted as it is.
 */
const TOKENS: Record<string, string> = {
  "#0ea5e9": "habitatge",
  "#22d3ee": "subministraments",
  "#16a34a": "alimentacio",
  "#6366f1": "transport",
  "#ef4444": "salut",
  "#a855f7": "compres",
  "#ec4899": "oci",
  "#94a3b8": "altres",
};

export function categoryColor(stored: string | null): string {
  const token = TOKENS[(stored ?? "").toLowerCase()];
  if (token) return `var(--cat-${token})`;
  return stored && /^#[0-9a-f]{6}$/i.test(stored) ? stored : "var(--cat-altres)";
}
