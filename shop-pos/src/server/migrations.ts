// Versioned schema migrations. Never edit a released migration: add a new one.
// Money columns are INTEGER paise. Quantities are INTEGER thousandths. Tax rates are basis points.

export const MIGRATIONS: { version: number; name: string; sql: string }[] = [
  {
    version: 1,
    name: 'initial schema',
    sql: `
CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE counters (
  name TEXT PRIMARY KEY,
  value INTEGER NOT NULL
);

CREATE TABLE registers (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE users (
  id INTEGER PRIMARY KEY,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  employee_code TEXT NOT NULL UNIQUE COLLATE NOCASE,
  full_name TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL CHECK (role IN ('owner','admin','cashier')),
  password_hash TEXT NOT NULL,
  pin_hash TEXT,
  permissions TEXT NOT NULL DEFAULT '[]',
  active INTEGER NOT NULL DEFAULT 1,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE devices (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  token_hash TEXT UNIQUE,
  register_id INTEGER REFERENCES registers(id),
  is_local INTEGER NOT NULL DEFAULT 0,
  revoked INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  last_seen_at TEXT,
  last_ip TEXT
);

CREATE TABLE pairing_codes (
  code_hash TEXT PRIMARY KEY,
  register_id INTEGER REFERENCES registers(id),
  created_by INTEGER NOT NULL REFERENCES users(id),
  expires_at TEXT NOT NULL,
  used INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  app TEXT NOT NULL CHECK (app IN ('pos','admin')),
  device_id INTEGER REFERENCES devices(id),
  created_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  revoked INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_sessions_user ON sessions(user_id);

CREATE TABLE shifts (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  device_id INTEGER REFERENCES devices(id),
  register_id INTEGER REFERENCES registers(id),
  started_at TEXT NOT NULL,
  ended_at TEXT,
  biz_date TEXT NOT NULL,
  end_reason TEXT
);
CREATE INDEX idx_shifts_user ON shifts(user_id, started_at);

CREATE TABLE payment_methods (
  id INTEGER PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('cash','upi','card','other')),
  active INTEGER NOT NULL DEFAULT 1,
  sort INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE cash_sessions (
  id INTEGER PRIMARY KEY,
  register_id INTEGER NOT NULL REFERENCES registers(id),
  status TEXT NOT NULL CHECK (status IN ('open','closed')),
  opened_by INTEGER NOT NULL REFERENCES users(id),
  opened_at TEXT NOT NULL,
  biz_date TEXT NOT NULL,
  opening_cash INTEGER NOT NULL CHECK (opening_cash >= 0),
  closed_by INTEGER REFERENCES users(id),
  closed_at TEXT,
  counted_cash INTEGER,
  expected_cash INTEGER,
  discrepancy INTEGER,
  close_note TEXT
);
CREATE UNIQUE INDEX idx_one_open_session ON cash_sessions(register_id) WHERE status = 'open';

CREATE TABLE categories (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE
);

CREATE TABLE suppliers (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  gstin TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE products (
  id INTEGER PRIMARY KEY,
  sku TEXT NOT NULL UNIQUE COLLATE NOCASE,
  barcode TEXT UNIQUE,
  name TEXT NOT NULL,
  category_id INTEGER REFERENCES categories(id),
  supplier_id INTEGER REFERENCES suppliers(id),
  hsn TEXT NOT NULL DEFAULT '',
  unit TEXT NOT NULL DEFAULT 'pcs',
  purchase_price INTEGER NOT NULL DEFAULT 0 CHECK (purchase_price >= 0),
  selling_price INTEGER NOT NULL CHECK (selling_price >= 0),
  tax_rate_bp INTEGER NOT NULL DEFAULT 0 CHECK (tax_rate_bp BETWEEN 0 AND 10000),
  price_includes_tax INTEGER NOT NULL DEFAULT 1,
  track_stock INTEGER NOT NULL DEFAULT 1,
  stock_milli INTEGER NOT NULL DEFAULT 0,
  low_stock_milli INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_products_name ON products(name);

CREATE TABLE sales (
  id INTEGER PRIMARY KEY,
  bill_no TEXT NOT NULL UNIQUE,
  idempotency_key TEXT NOT NULL UNIQUE,
  mode TEXT NOT NULL CHECK (mode IN ('quick','itemized')),
  invoice_type TEXT NOT NULL CHECK (invoice_type IN ('tax_invoice','receipt')),
  user_id INTEGER NOT NULL REFERENCES users(id),
  register_id INTEGER NOT NULL REFERENCES registers(id),
  device_id INTEGER REFERENCES devices(id),
  cash_session_id INTEGER NOT NULL REFERENCES cash_sessions(id),
  customer_name TEXT NOT NULL DEFAULT '',
  customer_phone TEXT NOT NULL DEFAULT '',
  customer_gstin TEXT NOT NULL DEFAULT '',
  interstate INTEGER NOT NULL DEFAULT 0,
  subtotal INTEGER NOT NULL,
  discount_total INTEGER NOT NULL,
  taxable_total INTEGER NOT NULL,
  cgst INTEGER NOT NULL,
  sgst INTEGER NOT NULL,
  igst INTEGER NOT NULL,
  round_off INTEGER NOT NULL,
  total INTEGER NOT NULL CHECK (total > 0),
  amount_received INTEGER NOT NULL,
  change_returned INTEGER NOT NULL CHECK (change_returned >= 0),
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  biz_date TEXT NOT NULL,
  prev_hash TEXT NOT NULL,
  hash TEXT NOT NULL
);
CREATE INDEX idx_sales_date ON sales(biz_date);
CREATE INDEX idx_sales_user ON sales(user_id, biz_date);
CREATE INDEX idx_sales_session ON sales(cash_session_id);

CREATE TABLE sale_items (
  id INTEGER PRIMARY KEY,
  sale_id INTEGER NOT NULL REFERENCES sales(id),
  product_id INTEGER REFERENCES products(id),
  name TEXT NOT NULL,
  sku TEXT NOT NULL DEFAULT '',
  hsn TEXT NOT NULL DEFAULT '',
  qty_milli INTEGER NOT NULL CHECK (qty_milli > 0),
  unit_price INTEGER NOT NULL,
  unit_cost INTEGER NOT NULL DEFAULT 0,
  discount INTEGER NOT NULL,
  tax_rate_bp INTEGER NOT NULL,
  price_includes_tax INTEGER NOT NULL,
  taxable INTEGER NOT NULL,
  cgst INTEGER NOT NULL,
  sgst INTEGER NOT NULL,
  igst INTEGER NOT NULL,
  line_total INTEGER NOT NULL
);
CREATE INDEX idx_sale_items_sale ON sale_items(sale_id);
CREATE INDEX idx_sale_items_product ON sale_items(product_id);

CREATE TABLE sale_payments (
  id INTEGER PRIMARY KEY,
  sale_id INTEGER NOT NULL REFERENCES sales(id),
  method_code TEXT NOT NULL,
  method_name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('cash','upi','card','other')),
  amount INTEGER NOT NULL CHECK (amount > 0),
  tendered INTEGER NOT NULL,
  change INTEGER NOT NULL CHECK (change >= 0),
  reference TEXT NOT NULL DEFAULT ''
);
CREATE INDEX idx_sale_payments_sale ON sale_payments(sale_id);

CREATE TABLE refunds (
  id INTEGER PRIMARY KEY,
  refund_no TEXT UNIQUE,
  idempotency_key TEXT NOT NULL UNIQUE,
  sale_id INTEGER NOT NULL REFERENCES sales(id),
  type TEXT NOT NULL CHECK (type IN ('refund','cancellation')),
  amount INTEGER NOT NULL CHECK (amount > 0),
  method_code TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('cash','upi','card','other')),
  reason TEXT NOT NULL,
  restock INTEGER NOT NULL DEFAULT 0,
  items_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL CHECK (status IN ('pending','approved','rejected')),
  requested_by INTEGER NOT NULL REFERENCES users(id),
  requested_at TEXT NOT NULL,
  register_id INTEGER REFERENCES registers(id),
  decided_by INTEGER REFERENCES users(id),
  decided_at TEXT,
  decision_note TEXT NOT NULL DEFAULT '',
  cash_session_id INTEGER REFERENCES cash_sessions(id),
  biz_date TEXT
);
CREATE INDEX idx_refunds_sale ON refunds(sale_id);
CREATE INDEX idx_refunds_status ON refunds(status);

CREATE TABLE expense_categories (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE expenses (
  id INTEGER PRIMARY KEY,
  category_id INTEGER NOT NULL REFERENCES expense_categories(id),
  amount INTEGER NOT NULL CHECK (amount > 0),
  description TEXT NOT NULL,
  method_code TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('cash','upi','card','other')),
  expense_date TEXT NOT NULL,
  responsible TEXT NOT NULL DEFAULT '',
  recorded_by INTEGER NOT NULL REFERENCES users(id),
  cash_session_id INTEGER REFERENCES cash_sessions(id),
  receipt_file TEXT,
  created_at TEXT NOT NULL,
  voided INTEGER NOT NULL DEFAULT 0,
  void_reason TEXT,
  voided_by INTEGER REFERENCES users(id),
  voided_at TEXT
);
CREATE INDEX idx_expenses_date ON expenses(expense_date);

CREATE TABLE cash_movements (
  id INTEGER PRIMARY KEY,
  cash_session_id INTEGER NOT NULL REFERENCES cash_sessions(id),
  type TEXT NOT NULL CHECK (type IN ('withdrawal','deposit')),
  amount INTEGER NOT NULL CHECK (amount > 0),
  reason TEXT NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id),
  approved_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  biz_date TEXT NOT NULL
);
CREATE INDEX idx_cash_movements_session ON cash_movements(cash_session_id);

CREATE TABLE stock_movements (
  id INTEGER PRIMARY KEY,
  product_id INTEGER NOT NULL REFERENCES products(id),
  type TEXT NOT NULL CHECK (type IN ('opening','purchase','sale','refund','adjustment')),
  qty_milli INTEGER NOT NULL,
  balance_after INTEGER NOT NULL,
  ref_type TEXT NOT NULL DEFAULT '',
  ref_id INTEGER,
  reason TEXT NOT NULL DEFAULT '',
  user_id INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE INDEX idx_stock_movements_product ON stock_movements(product_id, id);

CREATE TABLE purchases (
  id INTEGER PRIMARY KEY,
  supplier_id INTEGER REFERENCES suppliers(id),
  invoice_no TEXT NOT NULL DEFAULT '',
  purchase_date TEXT NOT NULL,
  total INTEGER NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  user_id INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL
);

CREATE TABLE purchase_items (
  id INTEGER PRIMARY KEY,
  purchase_id INTEGER NOT NULL REFERENCES purchases(id),
  product_id INTEGER NOT NULL REFERENCES products(id),
  qty_milli INTEGER NOT NULL CHECK (qty_milli > 0),
  unit_cost INTEGER NOT NULL CHECK (unit_cost >= 0)
);

CREATE TABLE receipt_prints (
  id INTEGER PRIMARY KEY,
  sale_id INTEGER NOT NULL REFERENCES sales(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  device_id INTEGER REFERENCES devices(id),
  kind TEXT NOT NULL CHECK (kind IN ('original','duplicate')),
  status TEXT NOT NULL CHECK (status IN ('pending','printed','failed')),
  printer TEXT NOT NULL DEFAULT '',
  error TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY,
  ts TEXT NOT NULL,
  user_id INTEGER,
  device_id INTEGER,
  ip TEXT NOT NULL DEFAULT '',
  action TEXT NOT NULL,
  entity TEXT NOT NULL DEFAULT '',
  entity_id TEXT NOT NULL DEFAULT '',
  details TEXT NOT NULL DEFAULT '{}',
  severity TEXT NOT NULL DEFAULT 'info' CHECK (severity IN ('info','warning','alert')),
  prev_hash TEXT NOT NULL,
  hash TEXT NOT NULL
);
CREATE INDEX idx_audit_ts ON audit_log(ts);

-- Completed financial records can never be changed or deleted. Corrections are new records.
CREATE TRIGGER sales_no_update BEFORE UPDATE ON sales BEGIN SELECT RAISE(ABORT, 'Completed sales cannot be modified'); END;
CREATE TRIGGER sales_no_delete BEFORE DELETE ON sales BEGIN SELECT RAISE(ABORT, 'Completed sales cannot be deleted'); END;
CREATE TRIGGER sale_items_no_update BEFORE UPDATE ON sale_items BEGIN SELECT RAISE(ABORT, 'Sale items cannot be modified'); END;
CREATE TRIGGER sale_items_no_delete BEFORE DELETE ON sale_items BEGIN SELECT RAISE(ABORT, 'Sale items cannot be deleted'); END;
CREATE TRIGGER sale_payments_no_update BEFORE UPDATE ON sale_payments BEGIN SELECT RAISE(ABORT, 'Payments cannot be modified'); END;
CREATE TRIGGER sale_payments_no_delete BEFORE DELETE ON sale_payments BEGIN SELECT RAISE(ABORT, 'Payments cannot be deleted'); END;
CREATE TRIGGER cash_movements_no_update BEFORE UPDATE ON cash_movements BEGIN SELECT RAISE(ABORT, 'Cash movements cannot be modified'); END;
CREATE TRIGGER cash_movements_no_delete BEFORE DELETE ON cash_movements BEGIN SELECT RAISE(ABORT, 'Cash movements cannot be deleted'); END;
CREATE TRIGGER stock_movements_no_update BEFORE UPDATE ON stock_movements BEGIN SELECT RAISE(ABORT, 'Stock history cannot be modified'); END;
CREATE TRIGGER stock_movements_no_delete BEFORE DELETE ON stock_movements BEGIN SELECT RAISE(ABORT, 'Stock history cannot be deleted'); END;
CREATE TRIGGER audit_no_update BEFORE UPDATE ON audit_log BEGIN SELECT RAISE(ABORT, 'Audit log cannot be modified'); END;
CREATE TRIGGER audit_no_delete BEFORE DELETE ON audit_log BEGIN SELECT RAISE(ABORT, 'Audit log cannot be deleted'); END;
CREATE TRIGGER expenses_no_delete BEFORE DELETE ON expenses BEGIN SELECT RAISE(ABORT, 'Expenses cannot be deleted; void them instead'); END;
CREATE TRIGGER expenses_only_void BEFORE UPDATE ON expenses
  WHEN OLD.voided = 1
    OR NEW.amount IS NOT OLD.amount OR NEW.category_id IS NOT OLD.category_id OR NEW.kind IS NOT OLD.kind
    OR NEW.method_code IS NOT OLD.method_code OR NEW.expense_date IS NOT OLD.expense_date
    OR NEW.cash_session_id IS NOT OLD.cash_session_id OR NEW.recorded_by IS NOT OLD.recorded_by
    OR NEW.description IS NOT OLD.description
  BEGIN SELECT RAISE(ABORT, 'Expenses cannot be edited; void and re-enter instead'); END;
CREATE TRIGGER refunds_no_delete BEFORE DELETE ON refunds BEGIN SELECT RAISE(ABORT, 'Refund records cannot be deleted'); END;
CREATE TRIGGER refunds_decided_final BEFORE UPDATE ON refunds WHEN OLD.status <> 'pending'
  BEGIN SELECT RAISE(ABORT, 'A decided refund cannot be changed'); END;
CREATE TRIGGER cash_sessions_closed_final BEFORE UPDATE ON cash_sessions WHEN OLD.status = 'closed'
  BEGIN SELECT RAISE(ABORT, 'A closed cash session cannot be changed'); END;
CREATE TRIGGER cash_sessions_no_delete BEFORE DELETE ON cash_sessions BEGIN SELECT RAISE(ABORT, 'Cash sessions cannot be deleted'); END;
`,
  },
  {
    version: 2,
    name: 'deleted products',
    // A deleted product leaves the inventory and billing but keeps its row, so past bills and stock history
    // stay complete. Its SKU and barcode are freed for reuse and remembered for "Restore".
    sql: `
ALTER TABLE products ADD COLUMN deleted_at TEXT;
ALTER TABLE products ADD COLUMN deleted_sku TEXT;
ALTER TABLE products ADD COLUMN deleted_barcode TEXT;
CREATE INDEX idx_products_deleted ON products(deleted_at);
`,
  },
  {
    version: 3,
    name: 'shift cash and screen lock',
    // Shifts keep the counted cash and totals; the billing screen can be locked without ending the login.
    // Shifts running during the update are ended (their earlier bills carry no shift), so every new shift is complete.
    sql: `
ALTER TABLE sessions ADD COLUMN locked_at TEXT;

ALTER TABLE shifts ADD COLUMN cash_recorded INTEGER NOT NULL DEFAULT 0;
ALTER TABLE shifts ADD COLUMN opening_cash INTEGER;
ALTER TABLE shifts ADD COLUMN opening_expected INTEGER;
ALTER TABLE shifts ADD COLUMN opening_session_id INTEGER REFERENCES cash_sessions(id);
ALTER TABLE shifts ADD COLUMN opening_skipped INTEGER NOT NULL DEFAULT 0;
ALTER TABLE shifts ADD COLUMN closing_cash INTEGER;
ALTER TABLE shifts ADD COLUMN closing_expected INTEGER;
ALTER TABLE shifts ADD COLUMN closing_session_id INTEGER REFERENCES cash_sessions(id);
ALTER TABLE shifts ADD COLUMN close_note TEXT NOT NULL DEFAULT '';
ALTER TABLE shifts ADD COLUMN bills INTEGER;
ALTER TABLE shifts ADD COLUMN sales_total INTEGER;
ALTER TABLE shifts ADD COLUMN cash_sales INTEGER;
ALTER TABLE shifts ADD COLUMN upi_sales INTEGER;
ALTER TABLE shifts ADD COLUMN card_sales INTEGER;
ALTER TABLE shifts ADD COLUMN other_sales INTEGER;
ALTER TABLE shifts ADD COLUMN discounts INTEGER;
ALTER TABLE shifts ADD COLUMN refunds INTEGER;
ALTER TABLE shifts ADD COLUMN payouts INTEGER;
ALTER TABLE shifts ADD COLUMN needs_review INTEGER NOT NULL DEFAULT 0;
ALTER TABLE shifts ADD COLUMN reviewed_by INTEGER REFERENCES users(id);
ALTER TABLE shifts ADD COLUMN reviewed_at TEXT;
ALTER TABLE shifts ADD COLUMN review_note TEXT NOT NULL DEFAULT '';

ALTER TABLE sales ADD COLUMN shift_id INTEGER REFERENCES shifts(id);
ALTER TABLE refunds ADD COLUMN shift_id INTEGER REFERENCES shifts(id);
ALTER TABLE expenses ADD COLUMN shift_id INTEGER REFERENCES shifts(id);
CREATE INDEX idx_sales_shift ON sales(shift_id);
CREATE INDEX idx_refunds_shift ON refunds(shift_id);
CREATE INDEX idx_expenses_shift ON expenses(shift_id);

UPDATE shifts SET end_reason = 'Ended: software updated',
  ended_at = MAX(started_at, COALESCE((SELECT MAX(last_seen_at) FROM sessions s WHERE s.user_id = shifts.user_id AND s.app = 'pos'), started_at))
  WHERE ended_at IS NULL;
UPDATE sessions SET revoked = 1 WHERE app = 'pos';

-- The screen lock moves from the old default of 10 minutes to 15; any other value was chosen by the owner and stays.
UPDATE settings SET value = json_set(value, '$.posIdleMinutes', 15) WHERE key = 'security' AND json_extract(value, '$.posIdleMinutes') = 10;

CREATE TRIGGER shifts_no_delete BEFORE DELETE ON shifts BEGIN SELECT RAISE(ABORT, 'Shifts cannot be deleted'); END;
CREATE TRIGGER shifts_ended_final BEFORE UPDATE ON shifts
  WHEN OLD.ended_at IS NOT NULL AND (
       OLD.reviewed_at IS NOT NULL
    OR NEW.user_id IS NOT OLD.user_id OR NEW.started_at IS NOT OLD.started_at OR NEW.ended_at IS NOT OLD.ended_at OR NEW.biz_date IS NOT OLD.biz_date
    OR NEW.end_reason IS NOT OLD.end_reason OR NEW.cash_recorded IS NOT OLD.cash_recorded OR NEW.needs_review IS NOT OLD.needs_review
    OR NEW.opening_cash IS NOT OLD.opening_cash OR NEW.opening_expected IS NOT OLD.opening_expected OR NEW.opening_skipped IS NOT OLD.opening_skipped
    OR NEW.closing_cash IS NOT OLD.closing_cash OR NEW.closing_expected IS NOT OLD.closing_expected OR NEW.close_note IS NOT OLD.close_note
    OR NEW.bills IS NOT OLD.bills OR NEW.sales_total IS NOT OLD.sales_total OR NEW.cash_sales IS NOT OLD.cash_sales OR NEW.upi_sales IS NOT OLD.upi_sales
    OR NEW.card_sales IS NOT OLD.card_sales OR NEW.other_sales IS NOT OLD.other_sales OR NEW.discounts IS NOT OLD.discounts
    OR NEW.refunds IS NOT OLD.refunds OR NEW.payouts IS NOT OLD.payouts)
  BEGIN SELECT RAISE(ABORT, 'An ended shift cannot be changed'); END;
`,
  },
];
