"use client";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";

export function AsOfPicker({ value, max }: { value: string; max: string }) {
  const router = useRouter();
  const path = usePathname();
  const sp = useSearchParams();
  const go = (d: string) => {
    const n = new URLSearchParams(sp);
    if (d) n.set("date", d); else n.delete("date");
    n.delete("page");
    router.push(`${path}?${n}`);
  };
  return (
    <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); go(String(new FormData(e.currentTarget).get("date") ?? "")); }}>
      <Field label="Value as at the end of" htmlFor="asof"><Input id="asof" name="date" type="date" max={max} defaultValue={value || max} key={value} className="w-44" /></Field>
      <Button type="submit" variant="secondary">Show</Button>
      {value ? <Button type="button" variant="ghost" onClick={() => go("")}>Back to now</Button> : null}
    </form>
  );
}
