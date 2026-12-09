import { z } from "zod";

const money = z.union([z.string().regex(/^\d{1,12}(\.\d{1,2})?$/), z.number().nonnegative()]).transform(String);
const qty = z.union([z.string().regex(/^\d{1,10}(\.\d{1,3})?$/), z.number().positive()]).transform(String);

/** Shape check only; every business rule is enforced again inside pos_create_sale. */
export const salePayloadSchema = z.object({
  client_txn_id: z.string().uuid(),
  register_id: z.string().uuid().nullish(),
  location_id: z.string().uuid().nullish(),
  items: z.array(z.object({
    product_id: z.string().uuid(),
    quantity: qty,
    discount_amount: money.optional(),
    discount_percent: z.union([z.number(), z.string()]).optional().nullable(),
    unit_price: money.optional(),
  })).min(1).max(500),
  bill_discount: z.object({ type: z.enum(["amount", "percent"]), value: money }).nullish(),
  payments: z.array(z.object({
    method: z.string().regex(/^[a-z0-9_]{2,20}$/),
    amount: money,
    tendered: money.optional().nullable(),
    reference: z.string().max(80).optional(),
  })).max(10),
  customer: z.object({
    name: z.string().max(120).optional(),
    phone: z.string().max(20).optional(),
    gstin: z.string().max(15).optional().nullable(),
    state_code: z.string().regex(/^\d{2}$/).optional().nullable(),
  }).optional(),
  notes: z.string().max(500).optional(),
  discount_approval_id: z.string().uuid().nullish(),
  offline: z.object({
    device_id: z.string().max(100),
    created_at: z.string().max(40),
    shift_id: z.string().uuid().nullish(),
  }).optional(),
});
export type SalePayload = z.infer<typeof salePayloadSchema>;
