-- Texts to pick from for the extra information on an article at the
-- checkout, e.g. "Name:" or "Farbe:", set up under Stammdaten.
CREATE TABLE note_preset (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    text TEXT NOT NULL UNIQUE,
    active INTEGER NOT NULL DEFAULT 1
);

-- The picked text of an open sale's article, kept apart from what was typed
-- (note): both together are the extra information. As the text itself, so a
-- preset changed or deactivated later doesn't alter the sale.
ALTER TABLE open_sale_item ADD COLUMN note_preset TEXT NOT NULL DEFAULT '';
