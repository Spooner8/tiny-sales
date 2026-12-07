-- Option groups ("Variantengruppen" in the app) are entered beforehand, e.g.
-- Grösse with S, M, L, XL, and variants pick their values from them. Free
-- text would spell the same colour in ten different ways.
CREATE TABLE option_group (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE option_value (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    option_group_id INTEGER NOT NULL REFERENCES option_group(id),
    value TEXT NOT NULL COLLATE NOCASE,
    -- Order in the lists, e.g. S before M.
    position INTEGER NOT NULL,
    UNIQUE (option_group_id, value)
);

-- An article's option values in display order. Replaces the free-text
-- article_option of 0009, which was never released.
CREATE TABLE article_option_value (
    article_id INTEGER NOT NULL REFERENCES article(id),
    position INTEGER NOT NULL,
    option_value_id INTEGER NOT NULL REFERENCES option_value(id),
    PRIMARY KEY (article_id, position)
);

CREATE INDEX idx_article_option_value_option_value_id ON article_option_value(option_value_id);

-- Options typed in as text so far become groups and values; spellings that
-- only differ in case are merged (NOCASE).
INSERT OR IGNORE INTO option_group (name)
SELECT name FROM article_option ORDER BY rowid;

INSERT OR IGNORE INTO option_value (option_group_id, value, position)
SELECT option_group.id, article_option.value, article_option.rowid
FROM article_option
JOIN option_group ON option_group.name = article_option.name
ORDER BY article_option.rowid;

INSERT INTO article_option_value (article_id, position, option_value_id)
SELECT article_option.article_id, article_option.position, option_value.id
FROM article_option
JOIN option_group ON option_group.name = article_option.name
JOIN option_value ON option_value.option_group_id = option_group.id AND option_value.value = article_option.value;

DROP TABLE article_option;
