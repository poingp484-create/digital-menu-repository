import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const { neutralize, toCsv } = await import("./export");

describe("csv export", () => {
  it("neutralises formula-like text", () => {
    expect(neutralize("=HYPERLINK(\"x\")")).toBe("'=HYPERLINK(\"x\")");
    expect(neutralize("+91 98")).toBe("'+91 98");
    expect(neutralize("-5")).toBe("'-5");
    expect(neutralize("@SUM")).toBe("'@SUM");
    expect(neutralize("Asha")).toBe("Asha");
  });
  it("quotes and keeps numbers numeric", () => {
    const csv = toCsv([{ a: 'He said "hi", ok', n: -12.5 }], [{ header: "A", value: (r) => r.a }, { header: "N", value: (r) => r.n, numeric: true }]);
    expect(csv).toBe('\uFEFFA,N\r\n"He said ""hi"", ok",-12.5\r\n');
  });
});
