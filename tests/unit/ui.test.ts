/**
 * Design-system helpers. No database: they only draw strings.
 */

import { describe, expect, test } from "bun:test";

import { Amount, Button, Field, Icon, Tabs } from "../../src/components/ui.ts";

const MINUS = "\u2212";

async function text(node: unknown): Promise<string> {
  return String(await node);
}

describe("Icon", () => {
  test("is a mask span hidden from assistive tech", async () => {
    const html = await text(Icon("home", "sm"));
    expect(html).toContain('class="ic ic-sm ic-home"');
    expect(html).toContain('aria-hidden="true"');
  });
});

describe("Button", () => {
  test("a primary button carries the variant class and its label", async () => {
    const html = await text(Button({ label: "Desa", variant: "primary", type: "submit" }));
    expect(html).toContain('class="btn btn-primary"');
    expect(html).toContain('type="submit"');
    expect(html).toContain("Desa");
  });

  test("an icon-only button needs an accessible name", async () => {
    expect(() => Button({ icon: "logout" })).toThrow(/ariaLabel/);
    const html = await text(Button({ icon: "logout", ariaLabel: "Surt" }));
    expect(html).toContain('class="btn btn-icon"');
    expect(html).toContain('aria-label="Surt"');
    expect(html).toContain('aria-hidden="true"');
  });
});

describe("Field", () => {
  test("points the label, the help and the error at the same control", async () => {
    const html = await text(
      Field({
        label: "Correu",
        name: "email",
        type: "email",
        autocomplete: "username",
        help: "El de sempre.",
        error: "Cal un correu",
        required: true,
      }),
    );
    expect(html).toContain('class="label" for="email"');
    expect(html).toContain('id="email"');
    expect(html).toContain('autocomplete="username"');
    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain('aria-describedby="email-error email-ajuda"');
    expect(html).toContain("Cal un correu");
    expect(html).toContain("El de sempre.");
  });
});

describe("Amount", () => {
  test("signs the figure and picks the class from the sign", async () => {
    const positive = await text(Amount(2150));
    expect(positive).toContain('class="amt pos num"');
    expect(positive).toContain("+2.150,00");

    const negative = await text(Amount(-13.72));
    expect(negative).toContain('class="amt num"');
    expect(negative).not.toContain("amt pos");
    expect(negative).not.toContain("amt zero");
    expect(negative).toContain(MINUS);

    const zero = await text(Amount(0));
    expect(zero).toContain('class="amt zero num"');
    expect(zero).toContain("0,00");

    const balanceZero = await text(Amount(0, "balance"));
    expect(balanceZero).toContain('class="amt zero num"');
    expect(balanceZero).not.toContain("+");
    expect(balanceZero).not.toContain(MINUS);
  });

  test("an estimate drops the cents and keeps the mark", async () => {
    const html = await text(Amount(2390, "estimate"));
    expect(html).toContain("≈");
    expect(html).toContain("2.390");
    expect(html).not.toContain("2.390,00");
  });
});

describe("Tabs", () => {
  test("marks the current tab as the current page", async () => {
    const html = await text(
      Tabs([
        { href: "/e/personal/moviments", label: "Tots" },
        {
          href: "/e/personal/moviments?vista=revisar",
          label: "Per revisar",
          active: true,
          count: 7,
        },
      ]),
    );
    expect(html).toContain('href="/e/personal/moviments?vista=revisar"');
    expect(html).toContain('aria-current="page"');
    expect(html).toContain('class="tab is-active"');
    expect(html).toContain(">7<");
  });
});
