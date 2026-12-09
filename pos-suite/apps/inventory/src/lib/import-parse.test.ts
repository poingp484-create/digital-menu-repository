import { describe, expect, it } from "vitest";
import { parseCsv, rowsToImport, TEMPLATE_CSV } from "./import-parse";

describe("import parsing", () => {
  it("parses quoted fields, doubled quotes, CRLF and a BOM", () => {
    expect(parseCsv('﻿a,b\r\n"x, y","say ""hi"""\r\n\r\n3,\n')).toEqual([["a", "b"], ["x, y", 'say "hi"'], ["3", ""]]);
  });
  it("maps headers, reports unknown and missing columns, strips the text apostrophe", () => {
    const r = rowsToImport([["SKU", "Name", "Colour"], ["'001", "Tea", "red"]]);
    expect(r.rows).toEqual([{ sku: "001", name: "Tea" }]);
    expect(r.unknown).toEqual(["colour"]);
    expect(r.missing).toEqual(["selling_price"]);
  });
  it("accepts its own template", () => {
    const r = rowsToImport(parseCsv(TEMPLATE_CSV));
    expect(r.missing).toEqual([]);
    expect(r.unknown).toEqual([]);
    expect(r.rows[0]).toMatchObject({ sku: "RICE-5KG", selling_price: "450", opening_stock: "24" });
  });
});
