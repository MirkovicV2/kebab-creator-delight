CREATE TABLE categories (id TEXT PRIMARY KEY, sort INTEGER NOT NULL, document TEXT NOT NULL);
CREATE TABLE modifier_groups (id TEXT PRIMARY KEY, document TEXT NOT NULL);
CREATE TABLE options (
  group_id TEXT NOT NULL REFERENCES modifier_groups(id), id TEXT NOT NULL, sort INTEGER NOT NULL,
  price_cents INTEGER NOT NULL, document TEXT NOT NULL, PRIMARY KEY (group_id,id)
);
CREATE TABLE products (
  id TEXT PRIMARY KEY, category_id TEXT NOT NULL REFERENCES categories(id), sort INTEGER NOT NULL,
  price_cents INTEGER NOT NULL CHECK(price_cents >= 0), available INTEGER NOT NULL DEFAULT 1 CHECK(available IN (0,1)),
  document TEXT NOT NULL
);
CREATE TABLE product_groups (
  product_id TEXT NOT NULL REFERENCES products(id), group_id TEXT NOT NULL REFERENCES modifier_groups(id),
  sort INTEGER NOT NULL, PRIMARY KEY(product_id,group_id)
);
CREATE TABLE allergens (id TEXT PRIMARY KEY, sort INTEGER NOT NULL, document TEXT NOT NULL);
CREATE TABLE restaurant (id INTEGER PRIMARY KEY CHECK(id=1), document TEXT NOT NULL, paused INTEGER NOT NULL DEFAULT 0);
CREATE TABLE opening_hours (weekday INTEGER PRIMARY KEY, label TEXT NOT NULL, display TEXT NOT NULL, windows TEXT NOT NULL);
CREATE TABLE zones (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, postcode TEXT NOT NULL, streets TEXT NOT NULL,
  minimum_cents INTEGER NOT NULL CHECK(minimum_cents>=0), fee_cents INTEGER NOT NULL CHECK(fee_cents>=0)
);
CREATE TABLE orders (
  number INTEGER PRIMARY KEY AUTOINCREMENT, ref TEXT NOT NULL UNIQUE, attempt TEXT NOT NULL UNIQUE,
  fingerprint TEXT NOT NULL, created INTEGER NOT NULL, name TEXT NOT NULL, phone TEXT NOT NULL,
  address TEXT NOT NULL, zone_name TEXT NOT NULL, subtotal_cents INTEGER NOT NULL,
  fee_cents INTEGER NOT NULL, total_cents INTEGER NOT NULL CHECK(total_cents=subtotal_cents+fee_cents),
  currency TEXT NOT NULL DEFAULT 'eur' CHECK(currency='eur'),
  payment TEXT NOT NULL DEFAULT 'pending' CHECK(payment IN ('pending','paid','expired','refunded')),
  stage TEXT NOT NULL DEFAULT 'waiting' CHECK(stage IN ('waiting','accepted','preparing','delivering','delivered','cancelled')),
  session_id TEXT UNIQUE, checkout_url TEXT, intent TEXT UNIQUE, paid_at INTEGER
);
CREATE TABLE order_lines (
  order_ref TEXT NOT NULL REFERENCES orders(ref), sort INTEGER NOT NULL, product_id TEXT NOT NULL,
  name TEXT NOT NULL, quantity INTEGER NOT NULL CHECK(quantity BETWEEN 1 AND 20),
  base_cents INTEGER NOT NULL, extras TEXT NOT NULL, unit_cents INTEGER NOT NULL, PRIMARY KEY(order_ref,sort)
);
CREATE TABLE stripe_events (id TEXT PRIMARY KEY, order_ref TEXT NOT NULL REFERENCES orders(ref), kind TEXT NOT NULL);
CREATE TABLE staff (
  username TEXT PRIMARY KEY, salt TEXT NOT NULL, verifier TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('staff','disabled'))
);
CREATE TABLE staff_sessions (token_hash TEXT PRIMARY KEY, username TEXT NOT NULL REFERENCES staff(username), expires INTEGER NOT NULL);
CREATE TABLE login_attempts (bucket TEXT PRIMARY KEY, failures INTEGER NOT NULL, expires INTEGER NOT NULL);
CREATE TABLE order_history (id INTEGER PRIMARY KEY, order_ref TEXT NOT NULL REFERENCES orders(ref), stage TEXT NOT NULL, actor TEXT NOT NULL, changed INTEGER NOT NULL);
CREATE INDEX orders_board ON orders(payment, number DESC);
CREATE INDEX order_history_ref ON order_history(order_ref);
CREATE TABLE catalog_revision (id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL);
INSERT INTO catalog_revision VALUES(1,0);
