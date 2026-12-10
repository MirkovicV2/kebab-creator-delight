CREATE TABLE ops_incidents (
  id INTEGER PRIMARY KEY,
  order_ref TEXT NOT NULL REFERENCES orders(ref),
  kind TEXT NOT NULL CHECK(kind IN ('unattended','unrecorded_payment','refund_overdue')),
  opened_at INTEGER NOT NULL,
  resolved_at INTEGER,
  UNIQUE(order_ref,kind)
);
CREATE INDEX ops_incidents_active ON ops_incidents(opened_at,id) WHERE resolved_at IS NULL;

-- A staff action or signed webhook closes its alert in the same transaction.
CREATE TRIGGER ops_resolve_incidents AFTER UPDATE OF payment,stage ON orders
BEGIN
  UPDATE ops_incidents SET resolved_at=MAX(opened_at,CAST(ROUND((julianday('now')-2440587.5)*86400000) AS INTEGER))
    WHERE order_ref=NEW.ref AND resolved_at IS NULL AND (
      (kind='unattended' AND (NEW.payment!='paid' OR NEW.stage!='waiting')) OR
      (kind='unrecorded_payment' AND NEW.payment IN ('paid','refunded')) OR
      (kind='refund_overdue' AND NEW.payment='refunded')
    ); END;

CREATE TABLE ops_checkout_checks (
  order_ref TEXT PRIMARY KEY REFERENCES orders(ref),
  next_check_at INTEGER NOT NULL,
  page_after TEXT
);
CREATE TABLE ops_monitor_state (
  id INTEGER PRIMARY KEY CHECK(id=1),
  lease_token TEXT, lease_until INTEGER NOT NULL DEFAULT 0,
  last_run_at INTEGER, last_successful_at INTEGER,
  error TEXT CHECK(error IN ('stripe_unconfigured','stripe_forbidden','stripe_unavailable'))
);
INSERT INTO ops_monitor_state(id) VALUES(1);
