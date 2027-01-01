import { describe, expect, test } from "bun:test";

import {
  FlowDetail,
  MoneyFlowCard,
  outletNodes,
  periodFlow,
  type FlowAddress,
} from "../../src/routes/analytics/money-flow.fragment.ts";
import { flowSchema, type FlowChoice } from "../../src/routes/analytics/analytics.schema.ts";
import { money, ZERO } from "../../src/lib/money.ts";
import { summariseFlow, type FlowMovement } from "../../src/services/money-flow.ts";

const category = (id: number, name: string, kind: "income" | "expense" = "expense") => ({
  id,
  name,
  color: "#16a34a",
  kind,
});
const FOOD = category(1, "Alimentació");
const TRAVEL = category(2, "Transport");
const PAY = category(3, "Nòmina", "income");

const movement = (
  amount: string,
  title: string,
  more: Partial<FlowMovement> = {},
): FlowMovement => ({
  amount,
  title,
  tags: [],
  isTransfer: false,
  category: FOOD,
  subcategory: null,
  ...more,
});

const MONTH = [
  movement("1000.00", "Empresa", { category: PAY }),
  movement("25.00", "Botiga", { category: FOOD }),
  movement("-200.00", "Mercat", { subcategory: "Supermercat" }),
  movement("-50.00", "mercat", { subcategory: "Supermercat" }),
  movement("-80.00", "Sopar", { tags: ["Menorca", "Aniversari"] }),
  movement("-120.00", "Ferri", { category: TRAVEL, tags: ["menorca"] }),
  movement("-30.00", "Bus", { category: TRAVEL }),
  movement("-5.00", "Caixer", { category: null }),
  movement("-400.00", "Traspàs", { category: null, isTransfer: true }),
  movement("60.00", "Traspàs", { category: null, isTransfer: true }),
];

const sum = (list: { amount: string }[]) =>
  list.reduce((all, { amount }) => all.plus(money(amount)), ZERO).toFixed(2);
const names = (list: { name: string; amount: string }[]) =>
  list.map(({ name, amount }) => [name, amount]);

const address: FlowAddress = ({ outlet, tags }) => ({
  page: `/p?${outlet}&${tags.join(",")}`,
  fragment: `/f?${outlet}&${tags.join(",")}`,
});

describe("where the money of a period goes", () => {
  test("categories, and what goes to another espai", () => {
    const flow = summariseFlow(MONTH, []);
    expect(names(flow.income)).toEqual([
      ["Nòmina", "1000.00"],
      ["Devolucions i abonaments", "25.00"],
      ["Un altre espai", "60.00"],
    ]);
    expect(names(flow.outlets)).toEqual([
      ["Alimentació", "330.00"],
      ["Transport", "150.00"],
      ["Sense classificar", "5.00"],
      ["Un altre espai", "400.00"],
    ]);
    expect(flow.left).toBe("200.00");
    expect(flow.betweenEspais).toBe("-340.00");
  });

  test("a chosen tag leaves its categories, and no euro is counted twice", () => {
    const flow = summariseFlow(MONTH, ["MENORCA"]);
    expect(names(flow.outlets)).toEqual([
      ["Alimentació", "250.00"],
      ["Transport", "30.00"],
      ["Sense classificar", "5.00"],
      ["Menorca", "200.00"],
      ["Un altre espai", "400.00"],
    ]);
    expect(sum(flow.outlets)).toBe(sum(summariseFlow(MONTH, []).outlets));
    expect(flow.outlets[3]?.concepts.map(({ filedIn }) => filedIn)).toEqual([
      "Transport",
      "Alimentació",
    ]);
  });

  test("a movement with two chosen tags goes with the first one", () => {
    const first = (chosen: string[]) =>
      names(summariseFlow(MONTH, chosen).outlets.filter(({ kind }) => kind === "tag"));
    expect(first(["Aniversari", "Menorca"])).toEqual([
      ["Aniversari", "80.00"],
      ["Menorca", "120.00"],
    ]);
    // Nothing is left for the second one, so it has no way out.
    expect(first(["Menorca", "Aniversari"])).toEqual([["Menorca", "200.00"]]);
  });

  test("a tag nobody has here changes nothing", () => {
    expect(summariseFlow(MONTH, ["Altra"])).toEqual(summariseFlow(MONTH, []));
  });

  test("concepts that read the same are one, and add up to their way out", () => {
    const [food] = summariseFlow(MONTH, []).outlets;
    expect(food?.concepts).toEqual([
      { name: "Mercat", filedIn: "Supermercat", amount: "250.00", movements: 2 },
      { name: "Sopar", filedIn: null, amount: "80.00", movements: 1 },
    ]);
    expect(sum(food?.concepts ?? [])).toBe(food?.amount ?? "");
  });
});

describe("the drawing of a period", () => {
  const draw = (movements: FlowMovement[], choice: FlowChoice) => {
    const flow = summariseFlow(movements, choice.tags);
    return periodFlow(flow, { outlets: flow.outlets, choice, address });
  };
  const side = (nodes: { amount: number }[]) =>
    nodes.reduce((all, { amount }) => all + amount, 0);

  test("both sides add up, with or without tags, saving or not", () => {
    const poor = MONTH.filter(({ category: own }) => own !== PAY);
    for (const movements of [MONTH, poor]) {
      for (const tags of [[], ["Menorca"]]) {
        const { from, to, amount } = draw(movements, { outlet: null, tags });
        expect(side(from)).toBeCloseTo(side(to), 2);
        expect(Number(amount)).toBeCloseTo(side(from), 2);
      }
    }
    expect(draw(poor, { outlet: null, tags: [] }).from.at(-1)?.name).toBe("Surt del saldo");
  });

  test("small categories are folded, and their line opens the list of them", async () => {
    const many = Array.from({ length: 10 }, (_, index) =>
      movement(`-${100 - index}.00`, "x", { category: category(index + 1, `C${index}`) }),
    );
    const { outlets } = summariseFlow(many, []);
    const nodes = (outlet: string) =>
      outletNodes({ outlets, choice: { outlet, tags: [] }, address });
    expect(nodes("altres")).toHaveLength(7);
    // One of the folded ones is open: its band is the shared one.
    expect(nodes("10").at(-1)?.link?.isOpen).toBe(true);

    const detail = String(
      await FlowDetail({
        outlets,
        choice: { outlet: "altres", tags: [] },
        address,
        movements: () => null,
      }),
    );
    expect(detail).toContain("C9");
    expect(detail).not.toContain("C5<");
  });

  test("an address that asks for what is not there opens the largest", async () => {
    const flow = summariseFlow(MONTH, []);
    const drawn = String(
      await MoneyFlowCard({
        name: "Personal",
        flow,
        choice: { outlet: "999", tags: [] },
        address,
        months: 1,
        movements: () => null,
        target: "#x",
      }),
    );
    expect(drawn).toContain('aria-label="Alimentació"');
  });

  test("a tag's name travels in the address, and a bad one is no error", () => {
    expect(flowSchema.parse({ etiquetes: "Reforma bany, Menorca,,Menorca" })).toEqual({
      outlet: null,
      tags: ["Reforma bany", "Menorca"],
    });
    expect(flowSchema.parse({ etiquetes: "x".repeat(900) }).tags).toEqual([]);
  });
});
