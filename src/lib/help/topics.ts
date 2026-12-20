import type { HelpTopic } from "./wiki";

/**
 * The help page for what is on screen, by the path of the page. Headings are
 * written as the wiki's anchors: lower case, spaces as hyphens. A heading
 * that was renamed only loses the jump; the page still opens.
 */
export function topicForPath(pathname: string): HelpTopic {
  const is = (prefix: string) => pathname === prefix || pathname.startsWith(`${prefix}/`);
  if (pathname === "/") return { page: "Checkout-DE" };
  if (is("/orders")) {
    return pathname.endsWith("/checkout")
      ? { page: "Checkout-DE", anchor: "auftrag-abrechnen" }
      : { page: "Customers-and-Orders-DE", anchor: "aufträge" };
  }
  if (is("/invoices")) {
    return { page: "Invoices-and-Reminders-DE", anchor: pathname.includes("/reminders/") ? "mahnungen" : "rechnungen" };
  }
  if (is("/customers")) return { page: "Customers-and-Orders-DE", anchor: "kunden" };
  if (is("/option-groups")) return { page: "Articles-and-Labels-DE", anchor: "varianten-grössen-farben-" };
  if (is("/note-presets")) return { page: "Articles-and-Labels-DE", anchor: "zusatztexte" };
  if (is("/labels") || is("/label-templates")) return { page: "Articles-and-Labels-DE", anchor: "etiketten" };
  if (is("/articles") || is("/product-groups") || is("/product-subgroups")) {
    return { page: "Articles-and-Labels-DE", anchor: "artikel" };
  }
  if (is("/sales")) return { page: "Sales-Returns-Statistics-DE", anchor: "verkaufsliste" };
  if (is("/statistics")) return { page: "Sales-Returns-Statistics-DE", anchor: "statistik" };
  if (is("/settings")) return { page: "Getting-Started-DE" };
  return { page: "Home-DE" };
}

/** The tabs of the settings, by their value. */
export const SETTINGS_TOPICS: Record<string, HelpTopic> = {
  company: { page: "Getting-Started-DE", anchor: "1-firmendaten" },
  documents: { page: "Getting-Started-DE", anchor: "2-quittungen-und-rechnungen" },
  data: { page: "Data-Backup-Updates-DE", anchor: "backup-und-wiederherstellen" },
  devices: { page: "Multiple-Devices-DE", anchor: "freigabe-starten" },
  system: { page: "Data-Backup-Updates-DE", anchor: "updates" },
};

/** For windows and panels that open over a page and have their own section. */
export const PAYING_TOPIC: HelpTopic = { page: "Checkout-DE", anchor: "bezahlen" };
export const RETURNS_TOPIC: HelpTopic = { page: "Sales-Returns-Statistics-DE", anchor: "retouren" };
export const PHONES_TOPIC: HelpTopic = { page: "Multiple-Devices-DE", anchor: "handys" };
export const DISPLAY_TOPIC: HelpTopic = { page: "Multiple-Devices-DE", anchor: "kundendisplay" };
