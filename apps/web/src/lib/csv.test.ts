import { describe, expect, it } from "vitest";
import { escapeCsv, toCsv } from "./csv";

describe("escapeCsv", () => {
  it("quotes commas, quotes, and newlines", () => {
    expect(escapeCsv("a,b")).toBe('"a,b"');
    expect(escapeCsv('say "hi"')).toBe('"say ""hi"""');
    expect(escapeCsv("line\nbreak")).toBe('"line\nbreak"');
  });

  it("neutralizes spreadsheet formulas", () => {
    expect(escapeCsv("=1+1")).toBe("'=1+1");
    expect(escapeCsv("+cmd")).toBe("'+cmd");
    expect(escapeCsv("-2")).toBe("'-2");
    expect(escapeCsv("@sum")).toBe("'@sum");
  });

  it("keeps ordinary values", () => {
    expect(escapeCsv("Goyal Heights")).toBe("Goyal Heights");
    expect(escapeCsv(null)).toBe("");
    expect(toCsv(["Name"], [["Amit"]])).toBe("Name\nAmit");
  });
});
