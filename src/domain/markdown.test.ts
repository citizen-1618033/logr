import { describe, expect, it } from "vitest";
import { flattenMarkdown } from "./markdown";

describe("flattenMarkdown", () => {
  it("keeps inline formatting untouched", () => {
    expect(flattenMarkdown("Ship the **landing page** with [the spec](https://x.test)."))
      .toBe("Ship the **landing page** with [the spec](https://x.test).");
  });

  it("folds the newlines of a paragraph into one line", () => {
    expect(flattenMarkdown("first line\nsecond line\n\nthird line")).toBe("first line second line third line");
  });

  it("turns bullet items into inline bullets", () => {
    expect(flattenMarkdown("- hero\n- pricing")).toBe("• hero • pricing");
  });

  it("keeps the markers of an ordered list", () => {
    expect(flattenMarkdown("1. one\n2. two")).toBe("1. one 2. two");
  });

  it("turns a heading into bold text", () => {
    expect(flattenMarkdown("## Heading\nbody")).toBe("**Heading** body");
  });

  it("drops the quote marker", () => {
    expect(flattenMarkdown("> quoted")).toBe("quoted");
  });

  it("drops the fence of a code block but keeps the code", () => {
    expect(flattenMarkdown("```ts\nconst a = 1;\n```")).toBe("const a = 1;");
  });

  it("flattens a table row into text and drops the separator row", () => {
    expect(flattenMarkdown("| a | b |\n| - | - |")).toBe("a b");
  });

  it("leaves a lone emphasis marker alone", () => {
    expect(flattenMarkdown("*italic* text")).toBe("*italic* text");
  });

  it("returns an empty string for an empty description", () => {
    expect(flattenMarkdown("   \n  ")).toBe("");
  });
});
