import { useState } from "react";

import { Button } from "../components/atoms/Button";
import { Modal } from "../components/molecules/Modal";
import { PageHeader } from "../components/molecules/PageHeader";
import { ShowInactiveToggle } from "../components/molecules/ShowInactiveToggle";
import { ArticleForm } from "../components/organisms/ArticleForm";
import { ArticleTable } from "../components/organisms/ArticleTable";
import { ArticleVariantForm } from "../components/organisms/ArticleVariantForm";
import {
  useArticlesQuery,
  useCreateArticle,
  useCreateArticleVariants,
  useDeactivateArticle,
  useSetArticleFavorites,
  useUpdateArticle,
} from "../hooks/useArticles";
import { useOpenSalesQuery } from "../hooks/useOpenSales";
import { useOptionGroupsQuery } from "../hooks/useOptionGroups";
import { useProductSubgroupsQuery } from "../hooks/useProductSubgroups";
import { useProductGroupsQuery } from "../hooks/useProductGroups";
import { favoriteArticles } from "../lib/favorites";
import { confirmAction } from "../lib/confirm";
import { reservedQuantities } from "../lib/openSales";
import type { Article } from "../types/article";

export function ArticlePage() {
  const { data: articles, isLoading } = useArticlesQuery();
  const { data: productGroups } = useProductGroupsQuery();
  const { data: productSubgroups } = useProductSubgroupsQuery();
  const { data: openSales } = useOpenSalesQuery();
  const { data: optionGroups } = useOptionGroupsQuery();
  const createMutation = useCreateArticle();
  const updateMutation = useUpdateArticle();
  const deactivateMutation = useDeactivateArticle();
  const variantsMutation = useCreateArticleVariants();
  const favoritesMutation = useSetArticleFavorites();

  const [editing, setEditing] = useState<Article | "new" | null>(null);
  const [variantSource, setVariantSource] = useState<Article | null>(null);
  const [showInactive, setShowInactive] = useState(false);

  const activeMutation = editing === "new" ? createMutation : updateMutation;
  const activeProductGroups = (productGroups ?? []).filter((g) => g.active);
  const activeProductSubgroups = (productSubgroups ?? []).filter((s) => s.active);
  const visibleArticles = (articles ?? []).filter((a) => showInactive || a.active);

  function closeForm() {
    setEditing(null);
    createMutation.reset();
    updateMutation.reset();
  }

  function closeVariantForm() {
    setVariantSource(null);
    variantsMutation.reset();
  }

  function handleToggleFavorite(article: Article) {
    const current = favoriteArticles(articles ?? []);
    favoritesMutation.mutate(
      article.favoritePosition !== null
        ? current.filter((a) => a.id !== article.id).map((a) => a.id)
        : [...current.map((a) => a.id), article.id],
    );
  }

  async function handleDeactivate(id: number) {
    if (await confirmAction("Artikel wirklich deaktivieren?", "Deaktivieren")) {
      deactivateMutation.mutate(id);
    }
  }

  return (
    <section>
      <PageHeader title="Artikel" action={<Button onClick={() => setEditing("new")}>Neuer Artikel</Button>} />

      <Modal
        open={editing !== null}
        title={editing === "new" ? "Neuer Artikel" : "Artikel bearbeiten"}
        onClose={closeForm}
        size="lg"
      >
        {editing && productGroups && productSubgroups && articles && optionGroups && (
          <ArticleForm
            initial={editing === "new" ? undefined : editing}
            productGroups={activeProductGroups}
            productSubgroups={activeProductSubgroups}
            articles={articles}
            optionGroups={optionGroups}
            submitting={activeMutation.isPending}
            errorMessage={activeMutation.error?.message}
            onCancel={closeForm}
            onSubmit={({
              optionValueIds,
              leaveVariantGroup,
              baseOrderable,
              baseOfferedValueIds,
              variantStates,
              productOptionGroups,
              ...values
            }) => {
              // New articles have no options yet: variants are created from an existing article.
              const action =
                editing === "new"
                  ? createMutation.mutateAsync(values)
                  : updateMutation.mutateAsync({
                      id: editing.id,
                      ...values,
                      optionValueIds,
                      leaveVariantGroup,
                      baseOrderable,
                      baseOfferedValueIds,
                      variantStates,
                      productOptionGroups,
                    });
              action.then(closeForm).catch(() => {});
            }}
          />
        )}
      </Modal>

      <Modal open={variantSource !== null} title="Varianten erstellen" onClose={closeVariantForm} size="lg">
        {variantSource && articles && optionGroups && (
          <ArticleVariantForm
            source={variantSource}
            articles={articles}
            optionGroups={optionGroups}
            submitting={variantsMutation.isPending}
            errorMessage={variantsMutation.error?.message}
            onCancel={closeVariantForm}
            onSubmit={(values) => {
              variantsMutation.mutateAsync(values).then(closeVariantForm).catch(() => {});
            }}
          />
        )}
      </Modal>

      {isLoading && <p>Wird geladen...</p>}

      {articles && productGroups && productSubgroups && (
        <ArticleTable
          articles={visibleArticles}
          productGroups={productGroups}
          productSubgroups={productSubgroups}
          onEdit={setEditing}
          onCreateVariants={setVariantSource}
          onDeactivate={handleDeactivate}
          onToggleFavorite={handleToggleFavorite}
          reserved={reservedQuantities(openSales ?? [])}
          toolbar={<ShowInactiveToggle checked={showInactive} onCheckedChange={setShowInactive} />}
        />
      )}

      {deactivateMutation.error && <p className="field-error">{deactivateMutation.error.message}</p>}
      {favoritesMutation.error && <p className="field-error">{favoritesMutation.error.message}</p>}
    </section>
  );
}
