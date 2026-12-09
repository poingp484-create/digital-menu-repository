import { requirePagePermission } from "@/lib/session";
import { PageHeader } from "@/components/ui/page";
import { ImportClient } from "./import-client";

export const metadata = { title: "Import products" };

export default async function ImportPage() {
  const s = await requirePagePermission("products.manage");
  return (
    <div>
      <PageHeader title="Import products" description="Add many products at once from a CSV or Excel file. Nothing is saved until every row is valid and you confirm." />
      <ImportClient canCost={s.perms.has("products.view_cost")} canStock={s.perms.has("inventory.receive")} canSupplier={s.perms.has("suppliers.manage")} />
    </div>
  );
}
