import { Settings2 } from "lucide-react";

import { Button } from "../../atoms/Button";
import { MAX_FAVORITES } from "../../../lib/favorites";
import { formatChf } from "../../../lib/money/change";
import type { Article } from "../../../types/article";

export interface FavoriteGridProps {
  /** In their order, at most MAX_FAVORITES. */
  favorites: Article[];
  /** Quantity per article id held by open sales. */
  reserved: Map<number, number>;
  onAdd: (article: Article) => void;
  onEdit: () => void;
}

/** The favorite articles as large buttons for the touch screen: name, price and what is left. */
export function FavoriteGrid({ favorites, reserved, onAdd, onEdit }: FavoriteGridProps) {
  const empty = Math.max(0, MAX_FAVORITES - favorites.length);
  return (
    <div className="favorite-grid-wrap">
      <div className="favorite-grid">
        {favorites.map((article) => {
          const free = article.stock - (reserved.get(article.id) ?? 0);
          return (
            <button key={article.id} type="button" className="favorite-tile" onClick={() => onAdd(article)}>
              <span className="favorite-tile-name">{article.name}</span>
              <span className="favorite-tile-price">{formatChf(article.salePriceCents)} CHF</span>
              <span className={free <= 0 ? "favorite-tile-stock favorite-tile-stock-low" : "favorite-tile-stock"}>
                Bestand {free}
              </span>
            </button>
          );
        })}
        {Array.from({ length: empty }, (_, index) => (
          <button key={`empty-${index}`} type="button" className="favorite-tile favorite-tile-empty" onClick={onEdit}>
            +
          </button>
        ))}
      </div>
      <Button type="button" variant="ghost" size="sm" className="favorite-edit" onClick={onEdit}>
        <Settings2 size={14} /> Favoriten bearbeiten
      </Button>
    </div>
  );
}
