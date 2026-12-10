-- Earlier attempts, including those interrupted before Stripe replied, used hosted Checkout.
ALTER TABLE orders ADD COLUMN checkout_ui TEXT NOT NULL DEFAULT 'hosted' CHECK(checkout_ui IN ('hosted','embedded'));
