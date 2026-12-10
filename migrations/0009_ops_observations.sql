CREATE TABLE ops_stage_observations (
  order_ref TEXT NOT NULL REFERENCES orders(ref),
  stage TEXT NOT NULL CHECK(stage IN ('waiting','cancelled')),
  first_seen_at INTEGER NOT NULL,
  PRIMARY KEY(order_ref,stage)
);
ALTER TABLE ops_checkout_checks ADD COLUMN inaccessible INTEGER NOT NULL DEFAULT 0 CHECK(inaccessible IN (0,1));
CREATE INDEX ops_checkout_inaccessible ON ops_checkout_checks(order_ref) WHERE inaccessible=1;
