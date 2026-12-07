import { openSaleApi } from "./api/openSale";
import type { OpenSale, SaveOpenSale } from "../types/openSale";

// The checkout changes open sales in the query cache right away (every scan
// must show at once) and persists them in the background. All database
// writes for open sales - and completing one - go through this serial queue,
// so a slower earlier save can never overwrite a later one or bring back a
// sale that was completed or cancelled in between.

let queueTail: Promise<unknown> = Promise.resolve();

/** Runs `task` after everything queued before it. */
export function enqueueOpenSaleTask<T>(task: () => Promise<T>): Promise<T> {
  const result = queueTail.then(task);
  queueTail = result.catch(() => undefined);
  return result;
}

/** Latest snapshot per open sale whose save is queued but hasn't run yet. */
const pendingSaves = new Map<string, Omit<SaveOpenSale, "isNew">>();

/** Opened here and not stored yet. Saving any other one never stores it
 * anew: another till may have completed it meanwhile. */
const unsaved = new Set<string>();

/** Opened at this till while the app runs; only these are reused or
 * cleared away when empty, never a tab another till works in. */
const own = new Set<string>();

/** Completed or cancelled here: news of it from another till comes late. */
const closed = new Set<string>();

/**
 * Why an open sale can't be saved or completed: another till completed or
 * cancelled it. Same text as CLOSED_ELSEWHERE in
 * src-tauri/src/features/open_sale/model.rs.
 */
const CLOSED_ELSEWHERE = "Dieser Verkauf wurde an einer anderen Kasse abgeschlossen oder abgebrochen";

export function isClosedElsewhere(err: unknown): boolean {
  return err instanceof Error && err.message.includes(CLOSED_ELSEWHERE);
}

/** Marks a sale just opened here, to be stored for the first time. */
export function markNewOpenSale(id: string) {
  unsaved.add(id);
  own.add(id);
}

export function isOwnOpenSale(id: string): boolean {
  return own.has(id);
}

/** A change of this sale is still to be saved here: it is newer than news from another till. */
export function hasPendingSave(id: string): boolean {
  return pendingSaves.has(id);
}

export function isUnsavedOpenSale(id: string): boolean {
  return unsaved.has(id);
}

export function wasClosedHere(id: string): boolean {
  return closed.has(id);
}

/** The sale is completed or cancelled (here or at another till): its queued save is dropped. */
export function forgetOpenSale(id: string) {
  pendingSaves.delete(id);
  unsaved.delete(id);
  closed.add(id);
}

export interface OpenSaleSyncError {
  message: string;
}

let syncError: OpenSaleSyncError | null = null;
const syncErrorListeners = new Set<() => void>();

function setSyncError(error: OpenSaleSyncError | null) {
  if (error === null && syncError === null) return;
  syncError = error;
  syncErrorListeners.forEach((listener) => listener());
}

function reportFailure(err: unknown) {
  setSyncError({ message: err instanceof Error ? err.message : String(err) });
}

export function subscribeOpenSaleSyncError(listener: () => void): () => void {
  syncErrorListeners.add(listener);
  return () => syncErrorListeners.delete(listener);
}

export function getOpenSaleSyncError(): OpenSaleSyncError | null {
  return syncError;
}

/**
 * Persists the open sale; rapid changes are coalesced into one write. A new
 * tab is stored (and so shown at the other tills) once something is in it.
 */
export function persistOpenSale(sale: OpenSale) {
  if (unsaved.has(sale.id) && isBlankOpenSale(sale)) {
    pendingSaves.delete(sale.id);
    return;
  }
  const alreadyQueued = pendingSaves.has(sale.id);
  pendingSaves.set(sale.id, toSnapshot(sale));
  if (alreadyQueued) return;
  enqueueOpenSaleTask(async () => {
    const snapshot = pendingSaves.get(sale.id);
    // Deleted after this save was queued.
    if (!snapshot) return;
    pendingSaves.delete(sale.id);
    await openSaleApi.save({ ...snapshot, isNew: unsaved.has(sale.id) });
    unsaved.delete(sale.id);
    setSyncError(null);
  }).catch(reportFailure);
}

export function deleteOpenSale(id: string) {
  const stored = !unsaved.has(id);
  forgetOpenSale(id);
  // Never stored: nothing to delete, nothing to tell the other tills.
  if (!stored) return;
  enqueueOpenSaleTask(() => openSaleApi.delete(id)).catch(reportFailure);
}

/** Loads the open sales once every queued write has been applied. */
export function loadOpenSales(): Promise<OpenSale[]> {
  return enqueueOpenSaleTask(() => openSaleApi.list());
}

function toSnapshot(sale: OpenSale): Omit<SaveOpenSale, "isNew"> {
  return {
    id: sale.id,
    number: sale.number,
    label: sale.label,
    discount: sale.discount,
    pickupNumber: sale.pickupNumber,
    items: sale.items,
  };
}

/** Quantity per article id held by open sales, optionally except one. */
export function reservedQuantities(openSales: OpenSale[], exceptId?: string): Map<number, number> {
  const reserved = new Map<number, number>();
  for (const sale of openSales) {
    if (sale.id === exceptId) continue;
    for (const item of sale.items) {
      reserved.set(item.articleId, (reserved.get(item.articleId) ?? 0) + item.quantity);
    }
  }
  return reserved;
}

/** Nothing worth keeping yet: no items and no name. */
export function isBlankOpenSale(sale: OpenSale): boolean {
  return sale.items.length === 0 && !sale.label?.trim();
}

export function openSaleTitle(sale: OpenSale): string {
  return sale.label?.trim() || `Verkauf ${sale.number}`;
}

/** Smallest tab number not used by another open sale. */
export function nextOpenSaleNumber(openSales: OpenSale[]): number {
  const used = new Set(openSales.map((sale) => sale.number));
  let number = 1;
  while (used.has(number)) number++;
  return number;
}

export function newOpenSaleId(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}
