-- An invoice withdrawn before it was paid, e.g. to be paid in cash after
-- all. It stays with its number and PDF; its sale gets the status
-- 'Cancelled' (left out of the sales and statistics, its stock is back),
-- and the order is open again.
ALTER TABLE invoice ADD COLUMN cancelled_at TEXT;

-- The order an invoice was issued for. Until now it was found through the
-- order's sale, which the order of a withdrawn invoice no longer has.
ALTER TABLE invoice ADD COLUMN customer_order_id INTEGER REFERENCES customer_order(id);
UPDATE invoice SET customer_order_id = (SELECT id FROM customer_order WHERE customer_order.sale_id = invoice.sale_id);
