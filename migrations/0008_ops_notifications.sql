CREATE TABLE ops_notifications (
  incident_id INTEGER NOT NULL REFERENCES ops_incidents(id),
  mode TEXT NOT NULL CHECK(mode IN ('preview','resend')),
  status TEXT NOT NULL CHECK(status IN ('pending','captured','sent','review')),
  message TEXT NOT NULL,
  first_attempt INTEGER,
  attempts INTEGER NOT NULL DEFAULT 0,
  retry_at INTEGER NOT NULL DEFAULT 0,
  lease TEXT,
  PRIMARY KEY (incident_id,mode)
);
