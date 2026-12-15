-- Articles shown as large buttons at the checkout, in this order (from 0);
-- empty for an article that isn't a favorite.
ALTER TABLE article ADD COLUMN favorite_position INTEGER;
