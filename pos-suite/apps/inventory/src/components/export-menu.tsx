"use client";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dropdown, DropdownContent, DropdownItem, DropdownTrigger } from "@/components/ui/dropdown";

/** Download as CSV, Excel or PDF. `href` is an export route; the format is added as ?format=. */
export function ExportMenu({ href, label = "Export", formats = ["csv", "xlsx", "pdf"] }: { href: string; label?: string; formats?: ("csv" | "xlsx" | "pdf")[] }) {
  const url = (f: string) => `${href}${href.includes("?") ? "&" : "?"}format=${f}`;
  const names = { csv: "CSV", xlsx: "Excel (.xlsx)", pdf: "PDF" } as const;
  return (
    <Dropdown>
      <DropdownTrigger asChild>
        <Button variant="secondary"><Download /> {label}</Button>
      </DropdownTrigger>
      <DropdownContent>
        {formats.map((f) => (
          <DropdownItem key={f} asChild><a href={url(f)} download>{names[f]}</a></DropdownItem>
        ))}
      </DropdownContent>
    </Dropdown>
  );
}
