import { useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { Button } from "../components/atoms/Button";
import { Input } from "../components/atoms/Input";
import { FormField } from "../components/molecules/FormField";
import { SaleDiscountFields } from "../components/molecules/SaleDiscountFields";
import { Modal } from "../components/molecules/Modal";
import { OpenSaleTabs } from "../components/molecules/OpenSaleTabs";
import type { OpenSaleTab } from "../components/molecules/OpenSaleTabs";
import { PageHeader } from "../components/molecules/PageHeader";
import { ArticlePicker } from "../components/organisms/ArticlePicker";
import { Cart } from "../components/organisms/Cart";
import { CheckoutBar } from "../components/organisms/CheckoutBar";
import { FavoriteGrid } from "../components/organisms/FavoriteGrid";
import { FavoritesEditor } from "../components/organisms/FavoritesEditor";
import type { CartLine } from "../components/organisms/Cart";
import { PaymentPanel } from "../components/organisms/PaymentPanel";
import { CustomerDisplayDialog } from "../components/organisms/CustomerDisplayDialog";
import { PhoneConnectDialog } from "../components/organisms/PhoneConnectDialog";
import type { PaymentConfirmDetails } from "../components/organisms/PaymentPanel";
import { DocumentView } from "../components/templates/DocumentView";
import { ProductionSheetDocument } from "../components/templates/ProductionSheetDocument";
import { Receipt } from "../components/templates/Receipt";
import { useArticlesQuery, useSetArticleFavorites } from "../hooks/useArticles";
import { useNotePresetsQuery } from "../hooks/useNotePresets";
import { useBarcodeScanner } from "../hooks/useBarcodeScanner";
import { useCompanyProfileQuery } from "../hooks/useCompanyProfile";
import { useCustomerOrdersQuery } from "../hooks/useCustomerOrders";
import { useCustomerDisplay, useRequestedOpenSaleId } from "../hooks/useDevices";
import {
  getRememberedOpenSaleId,
  useActiveOpenSaleId,
  useOpenSaleActions,
  useOpenSaleSyncError,
  useOpenSalesQuery,
} from "../hooks/useOpenSales";
import { useReceiptPreviewQuery, useSaleReceiptPrinter } from "../hooks/useReceiptPrinter";
import { useReceiptPaperSizeQuery } from "../hooks/useSettings";
import { useCreateSale } from "../hooks/useSale";
import { findArticleByCode } from "../lib/articleCode";
import { isBaseArticle } from "../lib/articleVariant";
import { favoriteArticles } from "../lib/favorites";
import { combineNote } from "../lib/itemNote";
import { formatChf } from "../lib/money/change";
import { cardTerminalApi } from "../lib/api/cardTerminal";
import { confirmAction } from "../lib/confirm";
import {
  EMPTY_LINE_DISCOUNT,
  lineUnitPriceCents,
  parseLineDiscount,
  parseSaleDiscount,
  saleDiscountCents,
} from "../lib/money/discount";
import type { DiscountableLine, LineDiscountDraft } from "../lib/money/discount";
import { isBlankOpenSale, isClosedElsewhere, isOwnOpenSale, openSaleTitle, reservedQuantities } from "../lib/openSales";
import { addInfoNotice, clearRequestedOpenSale } from "../lib/receivedSales";
import { doneDisplay, saleDisplay } from "../lib/customerDisplay";
import { saleProductionSheet } from "../lib/productionSheet";
import type { ProductionSheet } from "../lib/productionSheet";
import { IDLE_DISPLAY } from "../types/customerDisplay";
import type { Article } from "../types/article";
import { customerLabel } from "../types/customer";
import { formatOrderNumber, ORDER_STATUS_LABELS } from "../types/customerOrder";
import type { OpenSale, OpenSaleItem } from "../types/openSale";
import { paidAtCheckout } from "../types/sale";
import type { PaymentMethod, SaleWithItems } from "../types/sale";

const NO_RESERVATIONS = new Map<number, number>();

function toDiscountableLines(lines: CartLine[]): DiscountableLine[] {
  return lines.map((line) => ({
    lineTotalCents: line.unitPriceCents * line.quantity,
    discounted: line.unitPriceCents < line.article.totalPriceCents,
  }));
}

/** An empty tab this till opened: the one to work in next, or to clear away. */
function isOwnBlank(sale: OpenSale): boolean {
  return isBlankOpenSale(sale) && isOwnOpenSale(sale.id);
}

export function CheckoutPage() {
  const { data: articles, isLoading } = useArticlesQuery();
  const { data: openSales } = useOpenSalesQuery();
  const openSaleActions = useOpenSaleActions();
  const syncError = useOpenSaleSyncError();
  const [activeId, setActiveId] = useActiveOpenSaleId();
  const createSale = useCreateSale();
  const setFavorites = useSetArticleFavorites();
  const { data: notePresets } = useNotePresetsQuery();
  const { data: company } = useCompanyProfileQuery();
  const { data: paperSize } = useReceiptPaperSizeQuery();
  const receiptPrinter = useSaleReceiptPrinter();

  const [completedSale, setCompletedSale] = useState<SaleWithItems | null>(null);
  const receiptPreview = useReceiptPreviewQuery(completedSale);
  // The payment is being confirmed: the cart stays as it is until booked or back.
  const [reviewing, setReviewing] = useState(false);
  // What is being confirmed, for the customer display.
  const [reviewDetails, setReviewDetails] = useState<PaymentConfirmDetails | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);
  // The payment screen, opened with the method tapped below the cart.
  const [paying, setPaying] = useState<PaymentMethod | null>(null);
  const [editingFavorites, setEditingFavorites] = useState(false);
  const [pickingOrder, setPickingOrder] = useState(false);
  const [connectingPhone, setConnectingPhone] = useState(false);
  const [connectingDisplay, setConnectingDisplay] = useState(false);
  // Shown in place of the checkout, which stays mounted behind it: the entered
  // payment is kept, and the receipt isn't printed again on the way back.
  const [productionSheet, setProductionSheet] = useState<ProductionSheet | null>(null);
  const requestedSaleId = useRequestedOpenSaleId();
  const navigate = useNavigate();
  const { data: orders } = useCustomerOrdersQuery();
  // Orders paid at the checkout and not completed yet, oldest first.
  const ordersToCheckOut = (orders ?? [])
    .filter((order) => order.saleId === null && paidAtCheckout(order.paymentMethod) && order.items.length > 0)
    .reverse();

  // Always work in an open sale: the remembered one, a blank one, or a new one.
  useEffect(() => {
    if (!openSales || completedSale) return;
    if (openSales.some((sale) => sale.id === activeId)) return;
    // Read the cache rather than this render's data: StrictMode runs the
    // effect twice and the first run may just have created a sale.
    const sales = openSaleActions.getAll();
    const remembered = getRememberedOpenSaleId();
    const next =
      sales.find((sale) => sale.id === remembered) ?? sales.find(isOwnBlank) ?? openSaleActions.create();
    setActiveId(next.id);
  }, [openSales, activeId, completedSale, openSaleActions]);

  const activeArticles = (articles ?? []).filter((a) => a.active);
  const articlesById = new Map(activeArticles.map((a) => [a.id, a]));
  // A base article is a placeholder: its options are picked in an order.
  const sellableArticles = activeArticles.filter((a) => !isBaseArticle(a));
  const activeSale = openSales?.find((sale) => sale.id === activeId) ?? null;
  // Completing deletes the open sale: no changes while it is confirmed or in flight.
  const locked = createSale.isPending || reviewing;
  // Stock held by the other open sales is not available to this one.
  const reservedElsewhere = reservedQuantities(openSales ?? [], activeSale?.id);

  function buildLines(sale: OpenSale, reserved: Map<number, number>): CartLine[] {
    return sale.items
      .map((item) => {
        const article = articlesById.get(item.articleId);
        if (!article) return null;
        const draft = item.discount;
        const { discount, error } = parseLineDiscount(draft, article.salePriceCents);
        return {
          article,
          quantity: item.quantity,
          discountDraft: draft,
          discount,
          discountError: error,
          unitPriceCents: lineUnitPriceCents(article.salePriceCents, discount),
          reservedElsewhere: reserved.get(article.id) ?? 0,
          note: item.note,
          notePreset: item.notePreset,
        };
      })
      .filter((line): line is CartLine => line !== null);
  }

  const lines = activeSale ? buildLines(activeSale, reservedElsewhere) : [];
  const hasLineErrors = lines.some((line) => line.discountError !== null);

  const tabs: OpenSaleTab[] = (openSales ?? []).map((sale) => {
    const saleLines = toDiscountableLines(buildLines(sale, NO_RESERVATIONS));
    const subtotalCents = saleLines.reduce((sum, line) => sum + line.lineTotalCents, 0);
    const { discount } = parseSaleDiscount(sale.discount, subtotalCents);
    return {
      id: sale.id,
      title: openSaleTitle(sale),
      itemCount: sale.items.reduce((sum, item) => sum + item.quantity, 0),
      totalCents: subtotalCents - saleDiscountCents(saleLines, discount),
    };
  });

  // The customer display of this till: the booked sale, the active tab, or a welcome.
  const activeDiscountableLines = toDiscountableLines(lines);
  const activeSubtotalCents = activeDiscountableLines.reduce((sum, line) => sum + line.lineTotalCents, 0);
  const activeDiscountResult = activeSale
    ? parseSaleDiscount(activeSale.discount, activeSubtotalCents)
    : { discount: null, error: null };
  const activeDiscount = activeDiscountResult.discount;
  const activeDiscountCents = saleDiscountCents(activeDiscountableLines, activeDiscount);
  useCustomerDisplay(
    completedSale
      ? doneDisplay(completedSale.sale)
      : activeSale && lines.length > 0
        ? saleDisplay(
            lines.map((line) => ({
              name: line.article.name,
              quantity: line.quantity,
              unitPriceCents: line.unitPriceCents,
              listPriceCents: line.article.totalPriceCents,
              detail: combineNote(line.notePreset, line.note),
            })),
            activeDiscount,
            saleDiscountCents(activeDiscountableLines, activeDiscount),
            reviewing && reviewDetails
              ? { method: reviewDetails.paymentMethod, givenCents: reviewDetails.cashGivenCents }
              : null,
          )
        : IDLE_DISPLAY,
  );

  function changeActiveSale(change: (sale: OpenSale) => OpenSale) {
    if (!activeSale || locked) return;
    openSaleActions.update(activeSale.id, change);
  }

  function setItemQuantity(articleId: number, quantity: number) {
    changeActiveSale((sale) => {
      const exists = sale.items.some((item) => item.articleId === articleId);
      return {
        ...sale,
        items: exists
          ? sale.items.map((item) => (item.articleId === articleId ? { ...item, quantity } : item))
          : [...sale.items, { articleId, quantity, discount: EMPTY_LINE_DISCOUNT, note: "", notePreset: "" }],
      };
    });
  }

  function quantityInCart(articleId: number): number {
    return activeSale?.items.find((item) => item.articleId === articleId)?.quantity ?? 0;
  }

  // Quantities are not capped at the recorded stock: an article physically
  // at the counter exists, and the sale corrects a too-low stock (see the
  // hint in the cart and SaleRepository::create). Only pieces held by other
  // open sales are asked about, once the cart reaches what is left.
  async function confirmReservedStock(article: Article, currentQuantity: number): Promise<boolean> {
    const reserved = reservedElsewhere.get(article.id) ?? 0;
    const available = Math.max(article.stock - reserved, 0);
    const exceedsNow = currentQuantity + 1 > available && currentQuantity <= available;
    if (reserved === 0 || !exceedsNow) return true;
    return confirmAction(
      `"${article.name}": ${reserved} von ${article.stock} Stück sind in anderen offenen Verkäufen reserviert, ` +
        `verfügbar: ${available}.\n\nTrotzdem hinzufügen?`,
      "Trotzdem hinzufügen",
    );
  }

  async function addArticle(article: Article) {
    if (!activeSale || locked) return;
    const current = quantityInCart(article.id);
    if (!(await confirmReservedStock(article, current))) return;
    setItemQuantity(article.id, current + 1);
  }

  async function changeQuantity(articleId: number, quantity: number) {
    const article = articlesById.get(articleId);
    if (!article) return;
    if (quantity <= 0) {
      removeArticle(articleId);
      return;
    }
    const current = quantityInCart(articleId);
    if (quantity > current && !(await confirmReservedStock(article, current))) return;
    setItemQuantity(articleId, quantity);
  }

  function changeDiscount(articleId: number, draft: LineDiscountDraft) {
    changeActiveSale((sale) => ({
      ...sale,
      items: sale.items.map((item) => (item.articleId === articleId ? { ...item, discount: draft } : item)),
    }));
  }

  function changeNote(articleId: number, change: Partial<Pick<OpenSaleItem, "note" | "notePreset">>) {
    changeActiveSale((sale) => ({
      ...sale,
      items: sale.items.map((item) => (item.articleId === articleId ? { ...item, ...change } : item)),
    }));
  }

  function removeArticle(articleId: number) {
    changeActiveSale((sale) => ({ ...sale, items: sale.items.filter((item) => item.articleId !== articleId) }));
  }

  useBarcodeScanner(
    (code) => {
      const match = findArticleByCode(activeArticles, code);
      if (match && isBaseArticle(match)) {
        setScanError(`«${match.name}» ist ein Basisartikel und kann nur über einen Auftrag verkauft werden`);
      } else if (match) {
        void addArticle(match);
        setScanError(null);
      } else {
        setScanError(`Art-Nr. "${code}" nicht gefunden`);
      }
    },
    !completedSale && !pickingOrder && !paying && !productionSheet && articles !== undefined && activeSale !== null,
  );

  /**
   * A sale left without items or name isn't worth keeping as a tab. This
   * includes one a phone or another till opened and that was emptied here:
   * it is stored, so nobody is about to fill it. Another till's new empty tab
   * is never stored, so it is never in the list.
   */
  function dropActiveIfBlank() {
    if (activeSale && isBlankOpenSale(activeSale)) openSaleActions.remove(activeSale.id);
  }

  function selectSale(id: string) {
    if (locked) return;
    setPaying(null);
    setProductionSheet(null);
    if (id === activeId && !completedSale) return;
    dropActiveIfBlank();
    setCompletedSale(null);
    setScanError(null);
    createSale.reset();
    setActiveId(id);
  }

  function startAnotherSale() {
    if (locked) return;
    if (!completedSale && activeSale && isBlankOpenSale(activeSale)) return;
    setPaying(null);
    dropActiveIfBlank();
    const blank = openSaleActions.getAll().find(isOwnBlank);
    setCompletedSale(null);
    setScanError(null);
    createSale.reset();
    setActiveId((blank ?? openSaleActions.create()).id);
  }

  function handleConfirm(details: PaymentConfirmDetails) {
    if (!activeSale) return;
    createSale.mutate(
      {
        items: lines.map((line) => ({
          articleId: line.article.id,
          quantity: line.quantity,
          discount: line.discount,
          note: combineNote(line.notePreset, line.note) || null,
        })),
        paymentMethod: details.paymentMethod,
        cashGivenCents: details.cashGivenCents,
        pickupNumber: details.pickupNumber,
        discount: details.discount,
        label: activeSale.label,
        openSaleId: activeSale.id,
        cardPaymentRef: details.cardPaymentRef ?? null,
        cardProvider: details.cardProvider ?? null,
      },
      {
        onSuccess: (sale) => {
          if (details.cardChargedCents !== undefined) void cardTerminalApi.clearPayment(activeSale.id).catch(() => {});
          setReviewing(false);
          setPaying(null);
          setCompletedSale(sale);
          setActiveId(null);
        },
        // Completed at another till a moment earlier (on a shared NAS
        // database without word from it): nothing was booked here.
        onError: (err) => {
          if (!isClosedElsewhere(err)) return;
          addInfoNotice(
            details.cardChargedCents !== undefined
              ? `«${openSaleTitle(activeSale)}»: ${err.message}. ACHTUNG: Die Karte wurde bereits mit CHF ${formatChf(details.cardChargedCents)} belastet. Die Zahlung muss im SumUp-Konto zurückerstattet werden.`
              : `«${openSaleTitle(activeSale)}»: ${err.message}. Hier wurde nichts verbucht.`,
          );
          setReviewing(false);
          createSale.reset();
          openSaleActions.remove(activeSale.id);
        },
      },
    );
  }

  function startNewSale() {
    setCompletedSale(null);
    createSale.reset();
    receiptPrinter.resetErrors();
  }

  async function cancelSale() {
    if (!activeSale || locked) return;
    if (activeSale.items.length > 0 && !(await confirmAction("Verkauf abbrechen und Warenkorb leeren?", "Verkauf abbrechen"))) {
      return;
    }
    openSaleActions.remove(activeSale.id);
    setActiveId(null);
    setPaying(null);
    createSale.reset();
  }

  // Nothing left to pay: the sale was emptied, or completed or cancelled at another till.
  useEffect(() => {
    if (paying && (!activeSale || lines.length === 0) && !createSale.isPending) setPaying(null);
  }, [paying, activeSale, lines.length, createSale.isPending]);

  // Another till completed the sale being confirmed here: its tab is gone,
  // and so is the confirmation.
  useEffect(() => {
    if (reviewing && !activeSale && !createSale.isPending) setReviewing(false);
  }, [reviewing, activeSale, createSale.isPending]);

  // A sale a phone sent, to be shown ("Öffnen" in its notice); waits while
  // the current sale is being completed.
  useEffect(() => {
    if (!requestedSaleId || locked || !openSales?.some((sale) => sale.id === requestedSaleId)) return;
    clearRequestedOpenSale();
    selectSale(requestedSaleId);
  }, [requestedSaleId, locked, openSales]);

  /** Also before the sale is completed, so production can start right away. */
  function openProductionSheet() {
    if (!activeSale) return;
    setProductionSheet({
      name: openSaleTitle(activeSale),
      date: new Date().toLocaleString("de-CH", { dateStyle: "medium", timeStyle: "short" }),
      receiptNumber: null,
      orderNumber: null,
      pickupNumber: activeSale.pickupNumber.trim() || null,
      items: lines.map((line) => ({
        name: line.article.name,
        code: line.article.code,
        internalNumber: line.article.internalNumber,
        note: combineNote(line.notePreset, line.note) || null,
        quantity: line.quantity,
      })),
    });
  }

  const productionSheetView = productionSheet && (
    <DocumentView title="Produktionsschein" backLabel="Zurück zur Kasse" onBack={() => setProductionSheet(null)}>
      {(onReady) => <ProductionSheetDocument sheet={productionSheet} onReady={onReady} />}
    </DocumentView>
  );

  const tabBar = openSales && (
    <OpenSaleTabs
      tabs={tabs}
      activeId={completedSale ? null : activeId}
      onSelect={selectSale}
      onCreate={startAnotherSale}
      disabled={locked}
    />
  );

  const drawerButton = receiptPrinter.drawerEnabled && (
    <Button type="button" variant="secondary" onClick={receiptPrinter.openDrawer}>
      Kassenschublade öffnen
    </Button>
  );

  if (completedSale) {
    return (
      <>
        {productionSheetView}
        <section hidden={productionSheet !== null}>
          <PageHeader title="Kasse" action={drawerButton} />
          {tabBar}
          <Receipt
            sale={completedSale}
            company={company}
            paperSize={paperSize ?? "A4"}
            printAutomatically={receiptPrinter.printAutomatically}
            onNewSale={startNewSale}
            onProductionSheet={() => setProductionSheet(saleProductionSheet(completedSale))}
            receiptPrinter={
              receiptPrinter.enabled
                ? {
                    onPrint: (copy) => receiptPrinter.print(completedSale, copy),
                    printing: receiptPrinter.printing,
                    printed: receiptPrinter.printed(completedSale.sale.id),
                    error: receiptPrinter.printError ?? receiptPrinter.drawerError,
                    preview: receiptPreview.data,
                    previewError: receiptPreview.error?.message ?? null,
                  }
                : undefined
            }
          />
        </section>
      </>
    );
  }

  const orderPicker = (
    <Modal open={pickingOrder} title="Auftrag abrechnen" onClose={() => setPickingOrder(false)}>
      {ordersToCheckOut.length === 0 ? (
        <p className="muted">Keine offenen Aufträge zum Abrechnen an der Kasse.</p>
      ) : (
        <ul className="article-picker-results">
          {ordersToCheckOut.map((order) => (
            <li key={order.id} className="article-picker-result">
              <span>
                Auftrag {formatOrderNumber(order.id)} · {customerLabel(order.customerName, order.customerCompany)}
                <span className="article-picker-stock muted">
                  {ORDER_STATUS_LABELS[order.status]} · {formatChf(order.totalCents)} CHF
                </span>
              </span>
              <Button
                type="button"
                variant="secondary"
                onClick={() => void navigate({ to: "/orders/$orderId/checkout", params: { orderId: String(order.id) } })}
              >
                Abrechnen
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );

  return (
    <>
      {productionSheetView}
      <section hidden={productionSheet !== null}>
        <PageHeader
          title="Kasse"
          action={
            <div className="page-header-actions">
              {drawerButton}
              <Button type="button" variant="secondary" onClick={() => setConnectingPhone(true)}>
                Handy verbinden
              </Button>
              <Button type="button" variant="secondary" onClick={() => setConnectingDisplay(true)}>
                Kundendisplay
              </Button>
              <Button type="button" variant="secondary" onClick={() => setPickingOrder(true)}>
                Auftrag abrechnen{ordersToCheckOut.length > 0 ? ` (${ordersToCheckOut.length})` : ""}
              </Button>
            </div>
          }
        />
        {orderPicker}
        <FavoritesEditor
        open={editingFavorites}
        articles={activeArticles}
        saving={setFavorites.isPending}
        errorMessage={setFavorites.error?.message}
        onClose={() => {
          setEditingFavorites(false);
          setFavorites.reset();
        }}
        onSave={(ids) => setFavorites.mutate(ids, { onSuccess: () => setEditingFavorites(false) })}
      />
      <PhoneConnectDialog open={connectingPhone} onClose={() => setConnectingPhone(false)} />
        <CustomerDisplayDialog open={connectingDisplay} onClose={() => setConnectingDisplay(false)} />
        {receiptPrinter.drawerError && <p className="field-error">{receiptPrinter.drawerError}</p>}

        {(isLoading || !openSales) && <p>Wird geladen...</p>}

        {tabBar}
        {syncError && <p className="field-error">Offener Verkauf konnte nicht gespeichert werden: {syncError}</p>}

        {articles && activeSale && (
          <>
            {/* Hidden, not removed, while paying: the search and open notes are kept for the way back. */}
            <div hidden={paying !== null}>
              <div className="checkout-top">
                <div className="checkout-top-inputs">
                  <div className="open-sale-meta">
                    <Input
                      value={activeSale.label ?? ""}
                      onChange={(e) => changeActiveSale((sale) => ({ ...sale, label: e.target.value }))}
                      placeholder="Bezeichnung, z.B. Kundenname (optional)"
                      aria-label="Bezeichnung des Verkaufs"
                    />
                  </div>
                  <ArticlePicker
                    articles={sellableArticles}
                    onAdd={(article) => void addArticle(article)}
                    reserved={reservedQuantities(openSales ?? [])}
                  />
                </div>
                <FavoriteGrid
                  favorites={favoriteArticles(sellableArticles)}
                  reserved={reservedQuantities(openSales ?? [])}
                  onAdd={(article) => void addArticle(article)}
                  onEdit={() => setEditingFavorites(true)}
                />
              </div>
              {scanError && <p className="field-error">{scanError}</p>}
              <Cart
                key={activeSale.id}
                lines={lines}
                onChangeQuantity={(articleId, quantity) => void changeQuantity(articleId, quantity)}
                onChangeDiscount={changeDiscount}
                onChangeNote={changeNote}
                notePresets={(notePresets ?? [])
                  .filter((p) => p.active)
                  .map((p) => p.text)
                  .sort((a, b) => a.localeCompare(b, "de", { sensitivity: "base" }))}
                onRemove={removeArticle}
              />
              {lines.length > 0 && (
                <div className="checkout-extras">
                  <SaleDiscountFields
                    draft={activeSale.discount}
                    onChange={(discount) => changeActiveSale((sale) => ({ ...sale, discount }))}
                    subtotalCents={activeSubtotalCents}
                    hasDiscountedLines={activeDiscountableLines.some((line) => line.discounted)}
                    error={activeDiscountResult.error}
                  />
                  <FormField label="Abholnummer (optional)" htmlFor="pickup-number">
                    <Input
                      id="pickup-number"
                      value={activeSale.pickupNumber}
                      onChange={(e) => changeActiveSale((sale) => ({ ...sale, pickupNumber: e.target.value }))}
                      placeholder="z.B. 42"
                    />
                  </FormField>
                </div>
              )}
              {lines.length === 0 && !isOwnBlank(activeSale) && (
                // An emptied tab from a phone (or with a name) stays; it can be removed without adding something first.
                <Button type="button" variant="secondary" onClick={() => void cancelSale()}>
                  Verkauf abbrechen
                </Button>
              )}
              {lines.length > 0 && (
                <CheckoutBar
                  totalCents={activeSubtotalCents - activeDiscountCents}
                  discountCents={activeDiscountCents}
                  blocked={hasLineErrors || activeDiscountResult.error !== null}
                  onPay={setPaying}
                  onCancel={() => void cancelSale()}
                />
              )}
            </div>

            {paying !== null && lines.length > 0 && (
              <PaymentPanel
                key={`${activeSale.id}-${paying}`}
                lines={toDiscountableLines(lines)}
                initialPaymentMethod={paying}
                discountDraft={activeSale.discount}
                onDiscountDraftChange={(discount) => changeActiveSale((sale) => ({ ...sale, discount }))}
                discountFieldsHidden
                pickupNumber={activeSale.pickupNumber}
                blocked={hasLineErrors}
                submitting={createSale.isPending}
                errorMessage={createSale.error?.message}
                onConfirm={handleConfirm}
                onReviewChange={(details) => {
                  setReviewing(details !== null);
                  setReviewDetails(details);
                  createSale.reset();
                  if (details) receiptPrinter.onPaymentReview(details.paymentMethod);
                }}
                onBack={() => setPaying(null)}
                paymentMethodLocked
                paymentReference={activeSale.id}
                paymentName={openSaleTitle(activeSale)}
                onProductionSheet={openProductionSheet}
                onCancel={() => void cancelSale()}
              />
            )}
          </>
        )}
      </section>
    </>
  );
}
