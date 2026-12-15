import { createColumnHelper } from "@tanstack/react-table";
import { Star } from "lucide-react";
import type { ReactNode } from "react";

import { Badge } from "../../atoms/Badge";
import { Button } from "../../atoms/Button";
import { PriceTag } from "../../molecules/PriceTag";
import { FilterableTable } from "../FilterableTable";
import { canBeFavorite } from "../../../lib/favorites";
import type { Article } from "../../../types/article";
import type { ProductSubgroup } from "../../../types/productSubgroup";
import type { ProductGroup } from "../../../types/productGroup";

export interface ArticleTableProps {
  articles: Article[];
  productGroups: ProductGroup[];
  productSubgroups: ProductSubgroup[];
  onEdit: (article: Article) => void;
  /** Opens "Varianten erstellen" with this article as the source. */
  onCreateVariants: (article: Article) => void;
  onDeactivate: (id: number) => void;
  /** Puts the article among the favorites at the checkout or takes it off. */
  onToggleFavorite: (article: Article) => void;
  /** Quantity per article id held by open sales at the checkout. */
  reserved?: Map<number, number>;
  /** Shown next to the search above the table. */
  toolbar?: ReactNode;
}

const columnHelper = createColumnHelper<Article>();

const STATUS_ACTIVE = "Aktiv";
const STATUS_INACTIVE = "Inaktiv";
const STATUS_DISCONTINUED = "Auslaufend";
const STATUS_FINISHING = "Veredelung";

export function ArticleTable({
  articles,
  productGroups,
  productSubgroups,
  onEdit,
  onCreateVariants,
  onDeactivate,
  onToggleFavorite,
  reserved,
  toolbar,
}: ArticleTableProps) {
  const productGroupNameById = new Map(productGroups.map((g) => [g.id, g.name]));
  const productSubgroupNameById = new Map(productSubgroups.map((s) => [s.id, s.name]));
  const groupName = (article: Article) => productGroupNameById.get(article.productGroupId) ?? "";
  const subgroupName = (article: Article) => productSubgroupNameById.get(article.productSubgroupId) ?? "";
  // Products with a base article, which manages their variants. One without
  // (from before base articles) gets it through «Varianten» of a variant.
  const groupsWithBase = new Set(
    articles.filter((a) => a.variantGroupId !== null && a.options.length === 0).map((a) => a.variantGroupId),
  );
  const isManagedVariant = (article: Article) => article.options.length > 0 && groupsWithBase.has(article.variantGroupId);

  const columns = [
    columnHelper.accessor("code", {
      header: "Art-Nr.",
      meta: { searchable: true, filterable: true },
    }),
    columnHelper.accessor((a) => a.internalNumber ?? "", {
      id: "internalNumber",
      header: "Interne Nr.",
      cell: ({ getValue }) => getValue() || "–",
      meta: { searchable: true, filterable: true },
    }),
    columnHelper.accessor("name", {
      header: "Name",
      meta: { searchable: true, filterable: true, className: "col-name" },
    }),
    // The Stammartikel's number tells the products apart and finds the origin.
    columnHelper.accessor((a) => (a.variantBaseName ? `${a.variantBaseName} (${a.variantOriginCode})` : ""), {
      id: "variantGroup",
      header: "Variante von",
      cell: ({ getValue }) => getValue() || "–",
      // Filtering by it lists all variants of one product.
      meta: { searchable: true, filterable: true },
    }),
    columnHelper.accessor(groupName, {
      id: "productGroup",
      header: "Warengruppe",
      cell: ({ getValue }) => getValue() || "–",
      meta: { searchable: true, filterable: true },
    }),
    columnHelper.accessor(subgroupName, {
      id: "productSubgroup",
      header: "Warenuntergruppe",
      cell: ({ getValue }) => getValue() || "–",
      meta: { searchable: true, filterable: true },
    }),
    columnHelper.accessor((a) => a.components.map((c) => c.name).join(", "), {
      id: "components",
      header: "Veredelungen",
      cell: ({ getValue }) => getValue() || "–",
      // Filter by each finishing on its own, not by the joined text.
      getUniqueValues: (a) => a.components.map((c) => c.name),
      meta: { searchable: true, filterable: true },
    }),
    columnHelper.display({
      id: "price",
      header: "Preis (CHF)",
      cell: ({ row }) => (
        <PriceTag
          listPriceCents={row.original.totalPriceCents}
          salePriceCents={row.original.salePriceCents}
          discountPercent={row.original.discountPercent}
          withCurrency={false}
        />
      ),
    }),
    columnHelper.accessor("stock", { header: "Bestand" }),
    columnHelper.accessor((a) => reserved?.get(a.id) ?? 0, {
      id: "reserved",
      header: "Reserviert",
      // Held by open sales at the checkout, not booked yet.
      cell: ({ getValue }) => getValue() || "–",
    }),
    columnHelper.accessor((a) => (a.favoritePosition === null ? "" : "Favorit"), {
      id: "favorite",
      header: "Favorit",
      cell: ({ row }) => {
        const favorite = row.original.favoritePosition !== null;
        return (
          <Button
            variant="ghost"
            size="sm"
            title={favorite ? "Aus den Favoriten nehmen" : "Als Favorit in der Kasse"}
            aria-label={favorite ? "Aus den Favoriten nehmen" : "Als Favorit in der Kasse"}
            aria-pressed={favorite}
            // A base article is only ordered, never sold at the checkout.
            disabled={!favorite && !canBeFavorite(row.original)}
            onClick={() => onToggleFavorite(row.original)}
          >
            <Star size={16} className={favorite ? "favorite-star-on" : undefined} />
          </Button>
        );
      },
    }),
    columnHelper.accessor((a) => (a.active ? STATUS_ACTIVE : STATUS_INACTIVE), {
      id: "status",
      header: "Status",
      cell: ({ row }) => (
        <div className="row-actions">
          <Badge tone={row.original.active ? "success" : "neutral"}>
            {row.original.active ? STATUS_ACTIVE : STATUS_INACTIVE}
          </Badge>
          {row.original.discontinued && <Badge tone="warning">{STATUS_DISCONTINUED}</Badge>}
          {row.original.isFinishing && <Badge tone="primary">{STATUS_FINISHING}</Badge>}
        </div>
      ),
      // "Auslaufend" and "Veredelung" are flags next to active/inactive, not
      // further states, so an article shows up under each of its values.
      getUniqueValues: (a) => [
        a.active ? STATUS_ACTIVE : STATUS_INACTIVE,
        ...(a.discontinued ? [STATUS_DISCONTINUED] : []),
        ...(a.isFinishing ? [STATUS_FINISHING] : []),
      ],
      meta: { filterable: true },
    }),
    columnHelper.display({
      id: "actions",
      header: "Aktionen",
      cell: ({ row }) => (
        <div className="row-actions">
          <Button variant="secondary" size="sm" onClick={() => onEdit(row.original)}>
            Bearbeiten
          </Button>
          {/* A variant is managed through its product's base article. */}
          {isManagedVariant(row.original) ? (
            <Badge tone="neutral">Variante</Badge>
          ) : (
            <Button variant="secondary" size="sm" onClick={() => onCreateVariants(row.original)}>
              Varianten
            </Button>
          )}
          {row.original.active && (
            <Button variant="danger" size="sm" onClick={() => onDeactivate(row.original.id)}>
              Deaktivieren
            </Button>
          )}
        </div>
      ),
    }),
  ];

  return (
    <FilterableTable
      data={articles}
      columns={columns}
      searchPlaceholder="Artikel suchen (Name, Art-Nr., Interne Nr., Warengruppe...; * als Platzhalter)"
      toolbar={toolbar}
    />
  );
}
