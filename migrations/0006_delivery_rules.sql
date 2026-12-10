CREATE TABLE delivery_rules (
  id INTEGER PRIMARY KEY CHECK(id=1),
  version INTEGER NOT NULL DEFAULT 0,
  rules TEXT CHECK(rules IS NULL OR json_valid(rules)),
  confirmed_at INTEGER,
  updated_by TEXT,
  CHECK(version=0 OR rules IS NOT NULL)
);
INSERT INTO delivery_rules(id) VALUES(1);
CREATE TRIGGER revision_delivery_rules AFTER UPDATE ON delivery_rules BEGIN UPDATE catalog_revision SET revision=revision+1 WHERE id=1; END;
