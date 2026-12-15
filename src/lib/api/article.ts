import { invokeCommand } from "./client";
import type { Article, NewArticle, NewArticleVariants, UpdateArticle } from "../../types/article";

export const articleApi = {
  list: () => invokeCommand<Article[]>("list_articles"),
  create: (input: NewArticle) => invokeCommand<Article>("create_article", { input }),
  update: (input: UpdateArticle) => invokeCommand<Article>("update_article", { input }),
  createVariants: (input: NewArticleVariants) => invokeCommand<Article[]>("create_article_variants", { input }),
  setFavorites: (articleIds: number[]) => invokeCommand<void>("set_article_favorites", { articleIds }),
  deactivate: (id: number) => invokeCommand<void>("deactivate_article", { id }),
};
