import { isBaseArticle } from "./articleVariant";
import type { Article } from "../types/article";

/** Places at the checkout: 4 × 2 buttons. Mirrors MAX_FAVORITES in src-tauri/src/features/article/service.rs. */
export const MAX_FAVORITES = 8;

/** The favorites in their order; one no longer sold has no place. */
export function favoriteArticles(articles: Article[]): Article[] {
  return articles
    .filter((a) => a.active && a.favoritePosition !== null)
    .sort((a, b) => (a.favoritePosition ?? 0) - (b.favoritePosition ?? 0));
}

/** A product's base article is only ordered, never sold at the checkout, so it is no favorite. */
export function canBeFavorite(article: Article): boolean {
  return article.active && !isBaseArticle(article);
}
