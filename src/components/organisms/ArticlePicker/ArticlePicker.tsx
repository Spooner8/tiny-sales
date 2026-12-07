import { useMemo, useState } from "react";
import type { FormEvent } from "react";

import { Badge } from "../../atoms/Badge";
import { Button } from "../../atoms/Button";
import { Input } from "../../atoms/Input";
import { PriceTag } from "../../molecules/PriceTag";
import { VariantChooser } from "../VariantChooser";
import { findArticleByCode, formatArticleReference, matchesArticleSearch } from "../../../lib/articleCode";
import { isBaseArticle, sharedValues, variantProducts } from "../../../lib/articleVariant";
import type { PickedOption, VariantProduct, VariantSelection } from "../../../lib/articleVariant";
import type { Article } from "../../../types/article";
import type { OptionGroup } from "../../../types/optionGroup";

export interface ArticlePickerProps {
  articles: Article[];
  /** With `chooseVariants`, a base article comes with the values picked for it. */
  onAdd: (article: Article, options?: PickedOption[]) => void;
  /** Quantity per article id held by open sales; shows the stock when set. */
  reserved?: Map<number, number>;
  /** Shows the stock without reservations, e.g. in orders, for information. */
  showStock?: boolean;
  /**
   * Lists a product with variants once and picks the variant by its
   * options; the option groups give the order of their values.
   */
  chooseVariants?: { optionGroups: OptionGroup[] };
}

/** A search result: an article, or a product whose articles matched. */
type Entry = { kind: "article"; article: Article } | { kind: "product"; product: VariantProduct; matched: Article[] };

function StockInfo({ stock, reserved }: { stock: number; reserved: number }) {
  return (
    <span className="article-picker-stock muted">
      Bestand {stock}
      {reserved > 0 && ` · ${reserved} in offenen Verkäufen reserviert · verfügbar ${Math.max(stock - reserved, 0)}`}
    </span>
  );
}

export function ArticlePicker({
  articles,
  onAdd,
  reserved,
  showStock = reserved !== undefined,
  chooseVariants,
}: ArticlePickerProps) {
  const [code, setCode] = useState("");
  const [codeError, setCodeError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [choosing, setChoosing] = useState<{ product: VariantProduct; selection: VariantSelection; key: number } | null>(
    null,
  );
  const optionGroups = chooseVariants?.optionGroups;
  const products = useMemo(
    () => (optionGroups ? variantProducts(articles, optionGroups) : new Map<number, VariantProduct>()),
    [articles, optionGroups],
  );

  function handleCodeSubmit(event: FormEvent) {
    event.preventDefault();
    const trimmed = code.trim();
    if (!trimmed) return;

    const match = findArticleByCode(articles, trimmed);
    if (!match) {
      setCodeError(`Art-Nr. "${trimmed}" nicht gefunden`);
      return;
    }
    // A base article's options are picked first.
    const product = match.variantGroupId === null ? undefined : products.get(match.variantGroupId);
    if (product && isBaseArticle(match)) {
      choose(product, []);
      setCode("");
      setCodeError(null);
      return;
    }
    onAdd(match);
    setCode("");
    setCodeError(null);
  }

  const entries: Entry[] = [];
  if (query.trim().length > 0) {
    for (const article of articles.filter((a) => matchesArticleSearch(a, query))) {
      const product = article.variantGroupId === null ? undefined : products.get(article.variantGroupId);
      // The base article itself is never added; it is ordered through its
      // product, in the values offered for it.
      if (optionGroups && !product && isBaseArticle(article)) continue;
      const entry = product && entries.find((e) => e.kind === "product" && e.product === product);
      if (entry?.kind === "product") entry.matched.push(article);
      else entries.push(product ? { kind: "product", product, matched: [article] } : { kind: "article", article });
    }
  }
  // Searching with "*" (e.g. "Arden*M*Schwarz") also lists the matching
  // variants themselves, right after their product, for adding them directly.
  const listed: Entry[] = query.includes("*")
    ? entries.flatMap((entry) =>
        entry.kind === "product"
          ? [
              entry,
              ...entry.matched
                .filter((a) => entry.product.variants.includes(a))
                .map((article): Entry => ({ kind: "article", article })),
            ]
          : [entry],
      )
    : entries;
  const matches = listed.slice(0, 12);

  function choose(product: VariantProduct, matched: Article[]) {
    // What the search narrowed down to is picked already, e.g. "Arden*M".
    const selection = sharedValues(matched.filter((a) => a.options.length > 0));
    setChoosing((prev) => ({ product, selection, key: (prev?.key ?? 0) + 1 }));
    setQuery("");
  }

  return (
    <div className="article-picker">
      <form className="article-picker-scan" onSubmit={handleCodeSubmit}>
        <Input
          value={code}
          onChange={(e) => {
            setCode(e.target.value);
            setCodeError(null);
          }}
          placeholder="Art-Nr. scannen oder eingeben..."
          autoFocus
        />
        <Button type="submit">Hinzufügen</Button>
      </form>
      {codeError && <p className="field-error">{codeError}</p>}

      <Input
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Artikel suchen (Name, Art-Nr. oder Interne Nr.)..."
      />

      {matches.length > 0 && (
        <ul className="article-picker-results">
          {matches.map((entry) =>
            entry.kind === "product" ? (
              <li key={`product-${entry.product.variantGroupId}`} className="article-picker-result">
                <span>
                  {entry.product.baseName}{" "}
                  <span className="muted">
                    ·{" "}
                    {entry.product.variants.length === 1 ? "1 Variante" : `${entry.product.variants.length} Varianten`}{" "}
                    ({entry.product.dimensions.map((d) => d.name).join(", ")})
                  </span>
                </span>
                <Button type="button" variant="secondary" onClick={() => choose(entry.product, entry.matched)}>
                  Variante wählen
                </Button>
              </li>
            ) : (
              <ArticleResult
                key={entry.article.id}
                article={entry.article}
                stock={showStock ? { reserved: reserved?.get(entry.article.id) ?? 0 } : null}
                onAdd={() => {
                  onAdd(entry.article);
                  setQuery("");
                }}
              />
            ),
          )}
        </ul>
      )}

      {choosing && (
        <VariantChooser
          key={choosing.key}
          product={choosing.product}
          initialSelection={choosing.selection}
          showStock={showStock}
          onAdd={onAdd}
          onClose={() => setChoosing(null)}
        />
      )}
    </div>
  );
}

function ArticleResult({
  article,
  stock,
  onAdd,
}: {
  article: Article;
  /** Shows the stock, with what open sales reserve. */
  stock: { reserved: number } | null;
  onAdd: () => void;
}) {
  return (
    <li className="article-picker-result">
      <span>
        {article.name} <span className="muted">({formatArticleReference(article)})</span>
        {article.discontinued && (
          <>
            {" "}
            <Badge tone="warning">Auslaufend</Badge>
          </>
        )}
        {stock && <StockInfo stock={article.stock} reserved={stock.reserved} />}
      </span>
      <PriceTag
        listPriceCents={article.totalPriceCents}
        salePriceCents={article.salePriceCents}
        discountPercent={article.discountPercent}
      />
      <Button type="button" variant="secondary" onClick={onAdd}>
        Hinzufügen
      </Button>
    </li>
  );
}
