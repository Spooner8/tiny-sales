// The help is the GitHub wiki of the project (Spooner8/tiny-sales.wiki), read
// online whenever it is opened, so it is always the current text. The last
// text read is kept, so a till without internet still shows something.
//
// Page names, headings and image paths of the wiki are therefore an interface:
// renaming a page breaks links, renaming a heading only costs the jump to it
// (see lib/help/topics.ts and AGENTS.md).

const WIKI_RAW = "https://raw.githubusercontent.com/wiki/Spooner8/tiny-sales";
const WIKI_WEB = "https://github.com/Spooner8/tiny-sales/wiki";
const CACHE_PREFIX = "tiny-sales-help:";
const TIMEOUT_MS = 8000;

/** The German start page; the app is German only. */
export const HOME_PAGE = "Home-DE";

/** Wiki page names are plain; anything else in a link is not a page. */
const PAGE_NAME = /^[A-Za-z0-9_-]+$/;

export interface HelpTopic {
  page: string;
  /** Heading to scroll to, as `slugify` writes it. */
  anchor?: string;
}

export interface HelpText {
  text: string;
  /** Not read online just now: the last one read before. */
  cached: boolean;
}

export class HelpError extends Error {}

async function loadText(name: string): Promise<HelpText> {
  const key = CACHE_PREFIX + name;
  let response: Response;
  try {
    response = await fetch(`${WIKI_RAW}/${name}.md`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    // No connection: what was read last time, if anything.
    const stored = localStorage.getItem(key);
    if (stored !== null) return { text: stored, cached: true };
    throw new HelpError("Die Hilfe braucht eine Internetverbindung und konnte nicht geladen werden.");
  }
  if (response.status === 404) throw new HelpError("Diese Hilfeseite gibt es nicht (mehr).");
  if (!response.ok) throw new HelpError(`Die Hilfe konnte nicht geladen werden (Fehler ${response.status}).`);
  const text = await response.text();
  try {
    localStorage.setItem(key, text);
  } catch {
    // Storage full: it works without.
  }
  return { text, cached: false };
}

/** The language switch at the top of each page means nothing in an app that is German only. */
function withoutLanguageSwitch(text: string): string {
  return text.replace(/^[^\n]*🇬🇧[^\n]*🇩🇪[^\n]*\n+/, "");
}

export async function loadPage(page: string): Promise<HelpText> {
  if (!PAGE_NAME.test(page)) throw new HelpError("Diese Hilfeseite gibt es nicht.");
  const loaded = await loadText(page);
  return { ...loaded, text: withoutLanguageSwitch(loaded.text) };
}

export interface HelpPageLink {
  page: string;
  title: string;
}

/** The German list of pages from the wiki's sidebar. */
export async function loadPageList(): Promise<HelpPageLink[]> {
  const { text } = await loadText("_Sidebar");
  const lines = text.split(/\r?\n/);
  const german = lines.findIndex((line) => line.includes("🇩🇪"));
  const links: HelpPageLink[] = [];
  for (const line of lines.slice(german + 1)) {
    const match = /^\s*[-*]\s*\[([^\]]+)\]\(([^)#\s]+)\)/.exec(line);
    if (match && PAGE_NAME.test(match[2])) links.push({ title: match[1], page: match[2] });
  }
  return links;
}

/** Splits a link of a wiki page («Checkout-DE#bezahlen»); null if it leads somewhere else. */
export function parseWikiLink(href: string): HelpTopic | null {
  if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith("/")) return null;
  const [page, anchor] = href.split("#");
  if (!PAGE_NAME.test(page)) return null;
  return { page, anchor: anchor ? decodeURIComponent(anchor) : undefined };
}

/** Where an image of a page is, e.g. «images/checkout.png». */
export function imageUrl(src: string): string {
  return /^https?:/i.test(src) ? src : `${WIKI_RAW}/${src.replace(/^\.?\//, "")}`;
}

export function browserUrl(topic: HelpTopic): string {
  return `${WIKI_WEB}/${topic.page}${topic.anchor ? `#${topic.anchor}` : ""}`;
}

/** The anchor of a heading, the way GitHub writes it, so the same link works in the browser. */
export function slugify(text: string): string {
  return text
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .replace(/\s/g, "-");
}
