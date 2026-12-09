export const MOVEMENT_LABEL: Record<string, string> = {
  opening_stock: "Opening stock",
  purchase_receipt: "Goods received",
  sale: "Sale (POS)",
  sale_cancellation: "Bill cancelled (POS)",
  customer_return_restock: "Customer return to stock",
  customer_return_damaged: "Customer return, damaged",
  customer_return_inspection: "Customer return, for inspection",
  inspection_release: "Inspection released",
  damage_writeoff: "Damaged / expired / lost",
  damaged_disposal: "Damaged stock disposed",
  adjustment_increase: "Adjustment (+)",
  adjustment_decrease: "Adjustment (−)",
  count_adjustment: "Stock count correction",
  supplier_return: "Returned to supplier",
  reservation: "Reserved",
  reservation_release: "Reservation released",
  transfer_out: "Transfer out",
  transfer_in: "Transfer in",
  correction_reversal: "Correction",
};

export const DAMAGE_LABEL: Record<string, string> = { damaged: "Damaged", expired: "Expired", lost: "Lost" };

export const REASON_LABEL: Record<string, string> = {
  correction: "Correction",
  found: "Found",
  missing: "Missing",
  theft: "Theft",
  data_entry_error: "Data entry error",
  other: "Other",
};

export const PO_STATUS_LABEL: Record<string, string> = {
  draft: "Draft", ordered: "Ordered", partially_received: "Partly received", received: "Received", closed: "Closed", cancelled: "Cancelled",
};
