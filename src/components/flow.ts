/**
 * Where money comes from and where it goes, as bands as wide as the money. A
 * way out can be a link to what it is made of.
 *
 * Everything goes through one node in the middle: nobody can say which income
 * paid for which expense, so no band goes from one to the other.
 *
 * It is an SVG drawn here, with no script. A phone needs the names inside the
 * bands and not beside them, so it is drawn twice and the stylesheet shows one.
 */

import { html } from "hono/html";

import { balance } from "../lib/format.ts";
import type { Html } from "../lib/html.ts";

export interface FlowNode {
  name: string;
  amount: number;
  color: string;
  /** What is missing or left over: no income and no expense, so it is dashed. */
  isRemainder?: boolean;
  /** Goes after the amount. */
  note?: string;
  /** What opens its detail. Without it the node is only a drawing. */
  link?: FlowLink;
}

export interface FlowLink {
  key: string;
  /** The page with this detail open, and the fragment that draws it. */
  page: string;
  fragment: string;
  isOpen: boolean;
}

/** The last ones together when there are too many to tell apart. */
export function foldNodes(nodes: FlowNode[], most: number, folded: Omit<FlowNode, "amount">) {
  if (nodes.length <= most) return nodes;
  return [...nodes.slice(0, most - 1), { ...folded, amount: sum(nodes.slice(most - 1)) }];
}

/** The same green, lighter for each income after the first. */
export const incomeGreen = (index: number) =>
  `color-mix(in srgb, var(--pos) ${Math.max(40, 100 - index * 25)}%, var(--surface))`;

export interface FlowProps {
  from: FlowNode[];
  to: FlowNode[];
  through: string;
  /** All the money. The nodes are rounded one by one, and may be some cents away. */
  amount: string;
}

interface Shape {
  phone: boolean;
  width: number;
  /** Where each column starts. */
  columns: [number, number, number];
  node: number;
  longestName: number;
}

const WIDE: Shape = {
  phone: false,
  width: 600,
  columns: [160, 298, 440],
  node: 10,
  longestName: 24,
};
const PHONE: Shape = {
  phone: true,
  width: 326,
  columns: [0, 150, 318],
  node: 8,
  longestName: 18,
};

/** Height of all the money. */
const FLOW = 250;
/** Room for the two lines of a name, however little money it has. */
const LEAST = 16;
const GAP = 22;
const TWO_LINES = 34;
const TOP = 44;
const BOTTOM = 14;

export interface Placed extends FlowNode {
  y: number;
  height: number;
  /** Where its band meets the middle, from the top of the middle node. */
  meets: number;
}

const sum = (nodes: FlowNode[]) => nodes.reduce((all, { amount }) => all + amount, 0);

export function flowTotal({ from, to }: Pick<FlowProps, "from" | "to">): number {
  return Math.max(sum(from), sum(to));
}

const slot = (amount: number, total: number) => Math.max(LEAST, (amount / total) * FLOW) + GAP;

export function columnHeight(nodes: FlowNode[], total: number): number {
  return nodes.reduce((all, { amount }) => all + slot(amount, total), 0) - GAP;
}

/** One column, centred in `height`. No two names can touch. */
export function place(nodes: FlowNode[], total: number, height: number): Placed[] {
  let y = (height - columnHeight(nodes, total)) / 2;
  let meets = 0;
  return nodes.map((node) => {
    const own = (node.amount / total) * FLOW;
    const room = slot(node.amount, total);
    const placed = { ...node, y: y + (room - GAP - own) / 2, height: own, meets };
    y += room;
    meets += own;
    return placed;
  });
}

const shorten = (name: string, longest: number) =>
  name.length > longest ? `${name.slice(0, longest - 1).trimEnd()}…` : name;

const px = (value: number) => value.toFixed(1);

function Band(x0: number, y0: number, x1: number, y1: number, node: Placed): Html {
  const middle = px((x0 + x1) / 2);
  const { height, color, name, amount } = node;
  const d = `M${x0} ${px(y0)}C${middle} ${px(y0)} ${middle} ${px(y1)} ${x1} ${px(y1)}V${px(y1 + height)}C${middle} ${px(y1 + height)} ${middle} ${px(y0 + height)} ${x0} ${px(y0 + height)}Z`;
  return html`<path class="flux-cinta" d="${d}" style="fill:${color}">
    <title>${name}: ${balance(amount)}</title>
  </path>` as Html;
}

function NodeBar(x: number, { y, height, color, isRemainder }: Placed, width: number): Html {
  const tall = px(Math.max(3, height));
  return html`<rect
    class="${isRemainder ? "flux-resta" : ""}"
    x="${x}"
    y="${px(y)}"
    width="${width}"
    height="${tall}"
    rx="2"
    style="${isRemainder ? `stroke:${color}` : `fill:${color}`}"
  />` as Html;
}

function Name(node: Placed, side: "from" | "to", shape: Shape): Html {
  const { phone, columns, node: bar, longestName } = shape;
  const isFrom = side === "from";
  // On a phone the name lies on its band, unless it is what is missing and too
  // thin for that: it is the last one, so there is room under it.
  const below = phone && isFrom && node.isRemainder === true && node.height < TWO_LINES;
  const x = isFrom
    ? below
      ? columns[0]
      : phone
        ? columns[0] + bar + 7
        : columns[0] - 10
    : phone
      ? columns[2] - 7
      : columns[2] + bar + 10;
  const anchor = isFrom === phone ? "start" : "end";
  const y = below ? node.y + node.height + 18 : node.y + node.height / 2;
  return html`<text
      class="flux-nom"
      x="${x}"
      y="${px(y - 3)}"
      text-anchor="${anchor}"
      >${shorten(node.name, longestName)}</text
    ><text class="flux-import" x="${x}" y="${px(y + 14)}" text-anchor="${anchor}"
      >${balance(node.amount)}${node.note ? ` ${node.note}` : ""}</text
    >` as Html;
}

/** A way out: its band, its bar and its name, which are one link when it opens. */
function WayOut(node: Placed, shape: Shape, top: number): Html {
  const { columns, node: bar, width, phone } = shape;
  const [, middle, last] = columns;
  const drawn = html`${Band(middle + bar, top + node.meets, last, node.y, node)}
  ${NodeBar(last, node, bar)}${Name(node, "to", shape)}`;
  const { link } = node;
  if (link === undefined) return drawn as Html;

  // A thin band is hard to hit: the room around the name counts too.
  const tall = Math.max(TWO_LINES + 2, node.height);
  const x = phone ? middle + bar + 20 : last - 6;
  return html`<a
    id="${`sortida-${phone ? "mobil" : "gran"}-${link.key}`}"
    class="flux-sortida${link.isOpen ? " is-oberta" : ""}"
    href="${link.page}"
    hx-get="${link.fragment}"
    aria-label="${node.name}, ${balance(node.amount)}"
    aria-current="${link.isOpen ? "true" : "false"}"
  >
    ${drawn}
    <rect
      class="flux-toc"
      x="${x}"
      y="${px(node.y + (node.height - tall) / 2)}"
      width="${width - x}"
      height="${px(tall)}"
      rx="6"
    />
  </a>` as Html;
}

function Drawing({ from, to, through, amount }: FlowProps, shape: Shape): Html {
  const total = flowTotal({ from, to });
  const height = Math.max(FLOW, columnHeight(from, total), columnHeight(to, total));
  const shift = (nodes: Placed[]) => nodes.map((node) => ({ ...node, y: node.y + TOP }));
  const left = shift(place(from, total, height));
  const right = shift(place(to, total, height));
  const { columns, node: bar, width, phone } = shape;
  const [first, middle] = columns;
  const opens = to.some(({ link }) => link !== undefined);
  const top = TOP + (height - FLOW) / 2;
  const centre = middle + bar / 2;
  const label = [...from, ...to].map((one) => `${one.name}, ${balance(one.amount)}`).join("; ");

  return html`<svg
    class="flux ${phone ? "flux-mobil" : "flux-gran"}${to.some(({ link }) => link?.isOpen) ? " te-oberta" : ""}"
    viewBox="0 0 ${width} ${px(TOP + height + BOTTOM + (phone ? 12 : 0))}"
    role="${opens ? "group" : "img"}"
    aria-label="D'on venen i on van els diners. ${label}"
  >
    ${left.map((node) => Band(first + bar, node.y, middle, top + node.meets, node))}
    ${right.map((node) => WayOut(node, shape, top))}
    ${left.map((node) => NodeBar(first, node, bar))}
    <rect x="${middle}" y="${px(top)}" width="${bar}" height="${FLOW}" rx="2" class="flux-mig" />
    ${left.map((node) => Name(node, "from", shape))}
    <text class="flux-nom" x="${centre}" y="${px(top - 26)}" text-anchor="middle"
      >${shorten(through, shape.longestName)}</text
    >
    <text class="flux-import" x="${centre}" y="${px(top - 9)}" text-anchor="middle"
      >${balance(amount)}</text
    >
  </svg>` as Html;
}

export const Flow = (props: FlowProps): Html =>
  html`${Drawing(props, WIDE)}${Drawing(props, PHONE)}` as Html;
