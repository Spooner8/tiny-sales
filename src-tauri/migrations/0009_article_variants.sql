-- Variants: articles that are the same product in other options (e.g. a
-- shirt in other colours and sizes) share a variant group. Each variant stays
-- a full article with its own number, price and stock. Its name is the
-- group's base name followed by its option values, so receipts, invoices,
-- labels and statistics show the options without knowing about variants.
CREATE TABLE article_variant_group (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    base_name TEXT NOT NULL
);

ALTER TABLE article ADD COLUMN variant_group_id INTEGER REFERENCES article_variant_group(id);

CREATE INDEX idx_article_variant_group_id ON article(variant_group_id);

-- An article's options in display order, e.g. Farbe = Rot, Grösse = M.
CREATE TABLE article_option (
    article_id INTEGER NOT NULL REFERENCES article(id),
    position INTEGER NOT NULL,
    name TEXT NOT NULL,
    value TEXT NOT NULL,
    PRIMARY KEY (article_id, position)
);
