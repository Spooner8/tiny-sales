-- Extra information on an article at the checkout, e.g. "Name: Lena", as
-- typed; it moves to sale_item.note when the sale is completed.
ALTER TABLE open_sale_item ADD COLUMN note TEXT NOT NULL DEFAULT '';

-- What the open sale was called at the checkout, e.g. the customer's name.
-- Shown on the production sheet after the sale is completed, too.
ALTER TABLE sale ADD COLUMN label TEXT;
