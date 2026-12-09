/**
 * Error codes raised by database functions (RAISE ... message = '<CODE>').
 * PostgREST returns them as error.message; error.details carries extra data.
 */
export const ERROR_MESSAGES: Record<string, string> = {
  NOT_AUTHENTICATED: "Your session has ended. Please sign in again.",
  PERMISSION_DENIED: "You do not have permission to do this.",
  INSUFFICIENT_STOCK: "Not enough stock available.",
  DISCOUNT_APPROVAL_REQUIRED: "This discount needs approval from a manager.",
  DISCOUNT_APPROVAL_INVALID: "The discount approval is missing, used, expired or lower than this discount.",
  PAYMENT_MISMATCH: "Payments do not add up to the amount payable.",
  PAYMENT_REFERENCE_REQUIRED: "Enter the payment reference for this method.",
  INVALID_PAYMENT_METHOD: "That payment method is not available.",
  INVALID_PAYMENT_AMOUNT: "A payment amount is invalid.",
  SHIFT_REQUIRED: "Start a shift before billing.",
  SHIFT_ALREADY_OPEN: "You already have an open shift.",
  REGISTER_IN_USE: "Another person already has a shift open on this counter. Each cash drawer needs its own counter: choose another counter, or ask a manager to close that shift or add a counter in Settings.",
  SHIFT_NOT_OPEN: "This shift is not open.",
  EXPLANATION_REQUIRED: "The cash difference is above the limit. Explain the difference (at least 10 characters).",
  EMPTY_CART: "Add at least one item.",
  INVALID_DISCOUNT: "A discount is invalid.",
  INVALID_QUANTITY: "A quantity is invalid.",
  UNKNOWN_PRODUCT: "A product in the cart no longer exists.",
  PRODUCT_INACTIVE: "A product in the cart is archived.",
  INVALID_GSTIN: "The customer GSTIN is not valid.",
  INVALID_STATE_CODE: "The place of supply must be a 2-digit state code.",
  NOT_CANCELLABLE: "This bill cannot be cancelled.",
  NOT_REFUNDABLE: "This bill cannot be refunded.",
  REASON_REQUIRED: "A reason is required.",
  APPROVAL_ALREADY_PENDING: "A request is already waiting for approval.",
  ALREADY_DECIDED: "This request was already decided.",
  SELF_APPROVAL_FORBIDDEN: "Another authorised person must decide this request.",
  OWNER_ONLY: "Only the owner can do this.",
  OWNER_PROTECTED: "The owner account cannot be changed this way.",
  SELF_CHANGE_FORBIDDEN: "You cannot change your own account this way.",
  EMPLOYEE_CODE_TAKEN: "That employee code is already in use.",
  IMMUTABLE_FINANCIAL_RECORD: "Completed financial records cannot be changed.",
  OFFLINE_DISABLED: "Offline billing is disabled for this business.",
  INVALID_CATEGORY: "Choose a valid category.",
  SHIFT_RECONCILED: "This expense belongs to a reconciled shift. Void it and record a new one.",
  INSUFFICIENT_CASH: "The withdrawal is more than the cash in the drawer.",
  // Inventory
  APPROVAL_REQUIRED: "This change needs approval. Submit it as a request instead.",
  CANNOT_CANCEL: "Only a draft or placed order with nothing received can be cancelled.",
  CANNOT_CLOSE: "Only an order with at least one delivery can be closed.",
  CLIENT_TXN_ID_REQUIRED: "The request is missing its id. Reload the page and try again.",
  COUNT_CONFLICTS: "Some products were counted differently by different people. Settle them before submitting.",
  COUNT_IN_PROGRESS: "This product is in an open stock count. Finish or cancel the count first.",
  COUNT_NOT_OPEN: "This stock count is no longer open.",
  DESCRIPTION_REQUIRED: "Describe what happened (at least 3 characters).",
  DUPLICATE_PRODUCT: "A product appears twice. Combine the lines.",
  DUPLICATE_SUPPLIER: "A supplier is listed twice.",
  DUPLICATE: "That value is already used by another record.",
  INVALID_AMOUNT: "The amount is invalid or more than what is owed.",
  INVALID_ATTACHMENT: "The file is not in this business's storage.",
  INVALID_BUCKET: "Choose sellable or damaged stock.",
  INVALID_COST: "Enter a valid cost (zero or more).",
  INVALID_DATE: "The date is not valid.",
  INVALID_PAYLOAD: "The request is incomplete or too large.",
  INVALID_PRODUCTS: "Some products are unknown or do not track stock.",
  INVALID_RANGE: "Choose a period of at most one year.",
  INVALID_REASON_CODE: "Choose a reason.",
  INVALID_SCOPE: "Choose what to count.",
  NOTHING_COUNTED: "Count at least one product before submitting.",
  NOTHING_TO_COUNT: "There are no stock-tracked products in this selection.",
  NOT_DRAFT: "Only a draft order can be changed.",
  NOT_ON_ORDER: "A product is not on this purchase order.",
  ENTRY_ID_REQUIRED: "Each count entry needs an id.",
  NOT_IN_COUNT: "That product is not part of this count.",
  NOT_TRACKED: "This product does not track stock.",
  ONE_PREFERRED_SUPPLIER: "Only one supplier can be preferred.",
  OPENING_STOCK_EXISTS: "This product already has stock movements. Use goods receiving or an adjustment.",
  ORDER_NOT_OPEN: "This purchase order is not open for receiving.",
  OVER_RECEIPT: "That is more than is still due on the order.",
  PRODUCT_ARCHIVED: "A product is archived.",
  REJECT_REASON_REQUIRED: "Give a reason for the rejected quantity.",
  SUPPLIER_ARCHIVED: "The supplier is archived.",
  SUPPLIER_NOT_FOUND: "Choose an active supplier.",
  TXN_ID_CONFLICT: "This request id belongs to someone else. Reload and try again.",
  APPEND_ONLY: "History records cannot be changed.",
  IMMUTABLE_RECORD: "This record cannot be changed.",
  NOT_FOUND: "Not found.",
};

export interface ApiErrorShape {
  code: string;
  message: string;
  details?: unknown;
}

/** Turns a PostgREST/Supabase error into { code, message, details }. */
export function toApiError(err: { message?: string; details?: string | null; code?: string } | null | undefined): ApiErrorShape {
  const raw = err?.message ?? "UNKNOWN";
  const code = /^[A-Z_]+$/.test(raw) ? raw : err?.code === "23505" ? "DUPLICATE" : "UNKNOWN";
  let details: unknown = err?.details ?? undefined;
  if (typeof details === "string") {
    try {
      details = JSON.parse(details);
    } catch {
      /* plain text detail */
    }
  }
  let message = ERROR_MESSAGES[code] ?? (typeof details === "string" ? details : "Something went wrong. Please try again.");
  // Name the product when the database says which one it was.
  const sku = details && typeof details === "object" ? (details as { sku?: unknown }).sku : undefined;
  if (ERROR_MESSAGES[code] && typeof sku === "string" && sku) message = `${message} (SKU ${sku})`;
  return { code, message, details };
}
