-- A product's base article (its article without options) can be ordered
-- only if marked so, and then only in the option values offered for it,
-- e.g. 20 further foil colours that aren't articles of their own, or the
-- sizes a shirt can be ordered in.
ALTER TABLE article_variant_group ADD COLUMN base_orderable INTEGER NOT NULL DEFAULT 0;

CREATE TABLE article_variant_group_offered_value (
    variant_group_id INTEGER NOT NULL REFERENCES article_variant_group(id) ON DELETE CASCADE,
    -- A value removed from its option group is no longer offered.
    option_value_id INTEGER NOT NULL REFERENCES option_value(id) ON DELETE CASCADE,
    PRIMARY KEY (variant_group_id, option_value_id)
);

CREATE INDEX idx_article_variant_group_offered_value_option_value_id
    ON article_variant_group_offered_value(option_value_id);

-- The values picked for an ordered base article, as text (e.g. "Grün / M"):
-- receipts and invoices keep showing them as sold.
ALTER TABLE customer_order_item ADD COLUMN options TEXT;
ALTER TABLE sale_item ADD COLUMN options TEXT;
