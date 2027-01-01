import { describe, expect, test } from "bun:test";

import {
  columnHeight,
  Flow,
  flowTotal,
  place,
  type FlowNode,
} from "../../src/components/flow.ts";
import { coverageFlow } from "../../src/routes/analytics/summary.page.ts";
import type { FlowAddress } from "../../src/routes/analytics/money-flow.fragment.ts";
import type { Inflow } from "../../src/services/coverage.ts";
import type { Outlet } from "../../src/services/money-flow.ts";

const node = (amount: number, name = "x"): FlowNode => ({ name, amount, color: "red" });

const inflow = (monthly: string, isContribution = false): Inflow => ({
  id: 1,
  label: "Parella",
  isContribution,
  monthly,
  thisMonth: null,
});

const outlet = (amount: string, name = "Habitatge", more: Partial<Outlet> = {}): Outlet => ({
  key: name,
  kind: "category",
  categoryId: 1,
  name,
  color: null,
  amount,
  movements: 1,
  concepts: [],
  ...more,
});

const choice = { outlet: null, tags: [] };
const address: FlowAddress = ({ outlet: key }) => ({
  page: `/p/${key}`,
  fragment: `/f/${key}`,
});
const flowOf = (covered: Parameters<typeof coverageFlow>[0]) =>
  coverageFlow(covered, choice, address);

describe("the layout", () => {
  test("a band is as wide as its money, and they meet the middle one after the other", () => {
    const placed = place([node(75), node(25)], 100, 400);
    expect(placed.map(({ height }) => height)).toEqual([187.5, 62.5]);
    expect(placed.map(({ meets }) => meets)).toEqual([0, 187.5]);
  });

  test("the smallest ones still leave room for two lines of text", () => {
    const nodes = [node(1000), node(1), node(1), node(0.5)];
    const total = flowTotal({ from: nodes, to: [] });
    const placed = place(nodes, total, columnHeight(nodes, total));
    const centres = placed.map(({ y, height }) => y + height / 2);
    for (const [index, centre] of centres.entries()) {
      if (index > 0) expect(centre - (centres[index - 1] ?? 0)).toBeGreaterThanOrEqual(34);
    }
  });
});

describe("what the drawing of an espai says", () => {
  test("what is missing comes out of the balance, and both sides add up", () => {
    const flow = flowOf({
      inflows: [inflow("60.00"), inflow("20.00", true)],
      outlets: [outlet("70.00"), outlet("30.00", "Sense classificar")],
      cost: "100.00",
      gap: "-20.00",
    });
    expect(flow.from.map(({ name, amount }) => [name, amount])).toEqual([
      ["Parella", 60],
      ["Un altre espai", 20],
      ["Falten", 20],
    ]);
    expect(flow.to.map(({ name }) => name)).toEqual(["Habitatge", "Sense classificar"]);
  });

  test("what is left over stays in the account", () => {
    const flow = flowOf({
      inflows: [inflow("120.00")],
      outlets: [outlet("100.00")],
      cost: "100.00",
      gap: "20.00",
    });
    expect(flow.to.at(-1)).toMatchObject({ name: "Queda al compte", amount: 20 });
  });

  test("cents are not worth a band", () => {
    const flow = flowOf({
      inflows: [inflow("100.00")],
      outlets: [outlet("100.40")],
      cost: "100.40",
      gap: "-0.40",
    });
    expect(flow.from).toHaveLength(1);
  });

  test("without confirmed income it does not say that everything is missing", () => {
    const flow = flowOf({
      inflows: [],
      outlets: [outlet("100.00")],
      cost: "100.00",
      gap: "-100.00",
    });
    expect(flow.from.map(({ name }) => name)).toEqual(["Sense confirmar"]);
  });

  test("many categories are folded, and no money is lost", () => {
    const outlets = Array.from({ length: 12 }, (_, i) => outlet("10.00", `C${i}`));
    const { to } = flowOf({
      inflows: [inflow("120.00")],
      outlets,
      cost: "120.00",
      gap: "0.00",
    });
    expect(to).toHaveLength(7);
    expect(to.at(-1)).toMatchObject({ name: "Altres categories", amount: 60 });
  });

  test("a name is text and not markup", async () => {
    const drawn = String(
      await Flow({
        from: [node(1, "<b>a</b>")],
        to: [node(1)],
        through: "Pis",
        amount: "1.00",
      }),
    );
    expect(drawn).not.toContain("<b>");
  });
});
