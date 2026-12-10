ALTER TABLE orders ADD COLUMN email TEXT;

CREATE TABLE order_email_outbox (
  order_ref TEXT PRIMARY KEY REFERENCES orders(ref),
  order_number INTEGER NOT NULL,
  recipient TEXT NOT NULL,
  mode TEXT CHECK (mode IN ('preview','resend')),
  status TEXT NOT NULL CHECK (status IN ('pending','captured','sent','review','skipped')),
  created_at INTEGER NOT NULL,
  next_attempt_at INTEGER NOT NULL DEFAULT 0,
  attempts INTEGER NOT NULL DEFAULT 0,
  lease_token TEXT,
  lease_until INTEGER NOT NULL DEFAULT 0,
  first_send_at INTEGER,
  sender TEXT,
  subject TEXT,
  text_body TEXT,
  html_body TEXT,
  tracking_url TEXT,
  provider_id TEXT,
  finished_at INTEGER,
  last_error TEXT
);
CREATE INDEX order_email_ready ON order_email_outbox(status, next_attempt_at, lease_until);
