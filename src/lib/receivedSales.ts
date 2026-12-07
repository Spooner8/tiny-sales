// Sales phones sent to this till: a notice per sale until it is opened or
// dismissed, and the sale the checkout is asked to open. Kept outside React,
// as they arrive whatever page is shown.

export interface ReceivedSaleNotice {
  saleId: string;
  /** The phone's name. */
  from: string;
  /** The tab's title, e.g. the customer's name. */
  title: string;
  itemCount: number;
}

/** Something to know without anything to do, e.g. a tab another till completed. */
export interface InfoNotice {
  key: string;
  text: string;
}

let notices: ReceivedSaleNotice[] = [];
let infos: InfoNotice[] = [];
let requestedSaleId: string | null = null;
const listeners = new Set<() => void>();

function changed() {
  listeners.forEach((listener) => listener());
}

export function subscribeReceivedSales(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getReceivedSaleNotices(): ReceivedSaleNotice[] {
  return notices;
}

export function addReceivedSaleNotice(notice: ReceivedSaleNotice) {
  notices = [...notices.filter((n) => n.saleId !== notice.saleId), notice];
  changed();
}

export function dismissReceivedSaleNotice(saleId: string) {
  notices = notices.filter((n) => n.saleId !== saleId);
  changed();
}

export function getInfoNotices(): InfoNotice[] {
  return infos;
}

export function addInfoNotice(text: string) {
  infos = [...infos, { key: `${Date.now()}-${infos.length}`, text }];
  changed();
}

export function dismissInfoNotice(key: string) {
  infos = infos.filter((info) => info.key !== key);
  changed();
}

/** Asks the checkout to show this sale. */
export function requestOpenSale(saleId: string) {
  requestedSaleId = saleId;
  dismissReceivedSaleNotice(saleId);
}

export function getRequestedOpenSaleId(): string | null {
  return requestedSaleId;
}

export function clearRequestedOpenSale() {
  if (requestedSaleId === null) return;
  requestedSaleId = null;
  changed();
}
