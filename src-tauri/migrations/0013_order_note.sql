-- A note on the whole order, e.g. "Lieferung bis 20.12.", next to the notes
-- of its lines. Shown on the order confirmation and the invoice.
ALTER TABLE customer_order ADD COLUMN note TEXT;
