-- The withdrawn version 3 of the schema. It ran on a real shop database, so later migrations must work on top of it.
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
