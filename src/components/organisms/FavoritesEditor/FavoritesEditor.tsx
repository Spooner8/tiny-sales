import { ArrowDown, ArrowUp } from "lucide-react";
import { useState } from "react";

import { Button } from "../../atoms/Button";
import { Modal } from "../../molecules/Modal";
import { SearchDropdown } from "../../molecules/SearchDropdown";
import { formatArticleReference, matchesArticleSearch } from "../../../lib/articleCode";
import { canBeFavorite, favoriteArticles, MAX_FAVORITES } from "../../../lib/favorites";
import type { Article } from "../../../types/article";

export interface FavoritesEditorProps {
  open: boolean;
  articles: Article[];
  saving: boolean;
  errorMessage?: string | null;
  onClose: () => void;
  /** The favorites' article ids in their new order. */
  onSave: (articleIds: number[]) => void;
}

/** Picks the favorites and puts them in order; the order is the one at the checkout, left to right, top to bottom. */
export function FavoritesEditor({ open, articles, saving, errorMessage, onClose, onSave }: FavoritesEditorProps) {
  // Opened anew each time, so a cancelled change isn't kept.
  return (
    <Modal open={open} title="Favoriten" onClose={onClose} size="lg">
      {open && (
        <Editor articles={articles} saving={saving} errorMessage={errorMessage} onClose={onClose} onSave={onSave} />
      )}
    </Modal>
  );
}

function Editor({ articles, saving, errorMessage, onClose, onSave }: Omit<FavoritesEditorProps, "open">) {
  const [ids, setIds] = useState(() => favoriteArticles(articles).map((a) => a.id));
  const [query, setQuery] = useState("");
  const byId = new Map(articles.map((a) => [a.id, a]));
  const full = ids.length >= MAX_FAVORITES;
  const matches = query.trim()
    ? articles.filter((a) => canBeFavorite(a) && !ids.includes(a.id) && matchesArticleSearch(a, query))
    : [];

  function move(index: number, by: number) {
    const target = index + by;
    if (target < 0 || target >= ids.length) return;
    const next = [...ids];
    [next[index], next[target]] = [next[target], next[index]];
    setIds(next);
  }

  return (
    <div className="favorites-editor">
      <p className="muted">
        Bis zu {MAX_FAVORITES} Artikel als grosse Tasten in der Kasse, in dieser Reihenfolge von links nach rechts.
      </p>

      {full ? (
        <p className="muted">Alle {MAX_FAVORITES} Plätze sind belegt. Zum Ersetzen zuerst einen entfernen.</p>
      ) : (
        <SearchDropdown value={query} onChange={setQuery} placeholder="Artikel suchen und hinzufügen...">
          {matches.map((article) => (
            <li key={article.id} className="article-picker-result">
              <span>
                {article.name} <span className="muted">({formatArticleReference(article)})</span>
              </span>
              <span />
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  setIds([...ids, article.id]);
                  setQuery("");
                }}
              >
                Hinzufügen
              </Button>
            </li>
          ))}
        </SearchDropdown>
      )}

      {ids.length > 0 && (
        <ol className="favorites-editor-list">
          {ids.map((id, index) => (
            <li key={id}>
              <span className="favorites-editor-position">{index + 1}</span>
              <span className="favorites-editor-name">
                {byId.get(id)?.name} <span className="muted">({byId.get(id) && formatArticleReference(byId.get(id)!)})</span>
              </span>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                aria-label="Nach vorne"
                disabled={index === 0}
                onClick={() => move(index, -1)}
              >
                <ArrowUp size={14} />
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                aria-label="Nach hinten"
                disabled={index === ids.length - 1}
                onClick={() => move(index, 1)}
              >
                <ArrowDown size={14} />
              </Button>
              <Button type="button" variant="danger" size="sm" onClick={() => setIds(ids.filter((x) => x !== id))}>
                Entfernen
              </Button>
            </li>
          ))}
        </ol>
      )}

      {errorMessage && <p className="field-error">{errorMessage}</p>}

      <div className="form-actions">
        <Button type="button" disabled={saving} onClick={() => onSave(ids)}>
          {saving ? "Wird gespeichert..." : "Speichern"}
        </Button>
        <Button type="button" variant="secondary" onClick={onClose}>
          Abbrechen
        </Button>
      </div>
    </div>
  );
}
