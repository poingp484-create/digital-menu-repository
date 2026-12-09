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
  const message = ERROR_MESSAGES[code] ?? (typeof details === "string" ? details : "Something went wrong. Please try again.");
  return { code, message, details };
}
