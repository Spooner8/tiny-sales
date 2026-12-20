import { openUrl } from "@tauri-apps/plugin-opener";
import { useEffect, useMemo, useRef, useState } from "react";
import Markdown from "react-markdown";
import type { Components } from "react-markdown";
import remarkGfm from "remark-gfm";

import { useHelpPageListQuery, useHelpPageQuery } from "../../../hooks/useHelp";
import { browserUrl, HOME_PAGE, imageUrl, parseWikiLink, slugify } from "../../../lib/help/wiki";
import type { HelpTopic } from "../../../lib/help/wiki";
import { Button } from "../../atoms/Button";
import { Modal } from "../../molecules/Modal";

export interface HelpDialogProps {
  /** Null while closed; a new `nonce` jumps there again even to the same topic. */
  topic: (HelpTopic & { nonce: number }) | null;
  onClose: () => void;
}

/** The anchor ids are prefixed, so they can't clash with those of the app. */
const ID_PREFIX = "help-";

interface HastNode {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
}

function hastText(node: HastNode): string {
  return node.type === "text" ? (node.value ?? "") : (node.children ?? []).map(hastText).join("");
}

/** Gives the headings the ids of their anchors; the same heading twice gets -1, -2 ... as on GitHub. */
function rehypeHeadingIds() {
  return (tree: HastNode) => {
    const seen = new Map<string, number>();
    const visit = (node: HastNode) => {
      if (node.type === "element" && node.tagName && /^h[1-4]$/.test(node.tagName)) {
        const base = slugify(hastText(node));
        const count = seen.get(base) ?? 0;
        seen.set(base, count + 1);
        node.properties = { ...node.properties, id: ID_PREFIX + (count === 0 ? base : `${base}-${count}`) };
      }
      node.children?.forEach(visit);
    };
    visit(tree);
  };
}

async function openExternal(url: string) {
  try {
    await openUrl(url);
  } catch {
    window.open(url, "_blank", "noopener");
  }
}

/** The pages of the wiki, shown in the app: read online, with the links leading from page to page. */
export function HelpDialog({ topic, onClose }: HelpDialogProps) {
  const [current, setCurrent] = useState<HelpTopic>({ page: HOME_PAGE });
  const [history, setHistory] = useState<HelpTopic[]>([]);
  // Changes with every jump, also to the same place, so the page scrolls there again.
  const [jump, setJump] = useState(0);
  const contentRef = useRef<HTMLDivElement>(null);
  const open = topic !== null;
  const { data: page, error, isPending, refetch } = useHelpPageQuery(open ? current.page : null);
  const { data: pages } = useHelpPageListQuery(open);

  useEffect(() => {
    if (!topic) return;
    setCurrent({ page: topic.page, anchor: topic.anchor });
    setHistory([]);
    setJump(topic.nonce);
  }, [topic?.nonce]);

  function goTo(next: HelpTopic) {
    if (next.page === current.page) {
      setCurrent(next);
    } else {
      setHistory((previous) => [...previous, current]);
      setCurrent(next);
    }
    setJump((n) => n + 1);
    if (next.page !== current.page) contentRef.current?.scrollTo({ top: 0 });
  }

  function goBack() {
    const previous = history[history.length - 1];
    if (!previous) return;
    setHistory(history.slice(0, -1));
    setCurrent(previous);
    setJump((n) => n + 1);
  }

  // To the heading, or to the top. Images above it make the page longer once
  // they are loaded, so this is repeated for each one, until the reader scrolls.
  const readerMoved = useRef(false);
  const scrollToTarget = useRef(() => {});
  scrollToTarget.current = () => {
    const container = contentRef.current;
    if (!container || !page || readerMoved.current) return;
    const target = current.anchor ? container.querySelector(`#${CSS.escape(ID_PREFIX + current.anchor)}`) : null;
    if (target) target.scrollIntoView({ block: "start" });
    else container.scrollTo({ top: 0 });
  };
  useEffect(() => {
    readerMoved.current = false;
    scrollToTarget.current();
  }, [page, jump]);

  // Made once: new components every render would draw the page (and its images) anew.
  const navigate = useRef(goTo);
  navigate.current = goTo;
  const pageName = useRef(current.page);
  pageName.current = current.page;
  const components = useMemo<Components>(
    () => ({
      a({ href, children }) {
        return (
          <a
            href={href}
            onClick={(event) => {
              event.preventDefault();
              if (!href) return;
              const wikiLink = parseWikiLink(href);
              if (href.startsWith("#")) navigate.current({ page: pageName.current, anchor: decodeURIComponent(href.slice(1)) });
              else if (wikiLink) navigate.current(wikiLink);
              else void openExternal(href);
            }}
          >
            {children}
          </a>
        );
      },
      img: ({ src, alt }) => (
        <img src={imageUrl(typeof src === "string" ? src : "")} alt={alt ?? ""} onLoad={() => scrollToTarget.current()} />
      ),
    }),
    [],
  );

  return (
    <Modal open={open} title="Hilfe" onClose={onClose} size="xl">
      <div className="help">
        <nav className="help-nav" aria-label="Hilfeseiten">
          {(pages ?? [{ page: HOME_PAGE, title: "Start" }]).map((link) => (
            <button
              key={link.page}
              type="button"
              className={link.page === current.page ? "help-nav-item active" : "help-nav-item"}
              onClick={() => goTo({ page: link.page })}
            >
              {link.title}
            </button>
          ))}
        </nav>
        <div className="help-main">
          <div className="help-toolbar">
            <Button type="button" variant="secondary" size="sm" disabled={history.length === 0} onClick={goBack}>
              Zurück
            </Button>
            <Button type="button" variant="secondary" size="sm" onClick={() => goTo({ page: HOME_PAGE })}>
              Start
            </Button>
            <Button type="button" variant="secondary" size="sm" onClick={() => void openExternal(browserUrl(current))}>
              Im Browser öffnen
            </Button>
          </div>
          <div
            className="help-content"
            ref={contentRef}
            onWheel={() => (readerMoved.current = true)}
            onPointerDown={() => (readerMoved.current = true)}
            onKeyDown={() => (readerMoved.current = true)}
          >
            {isPending && <p className="muted">Wird geladen...</p>}
            {error && (
              <>
                <p className="field-error">{error.message}</p>
                <Button type="button" variant="secondary" size="sm" onClick={() => void refetch()}>
                  Erneut versuchen
                </Button>
              </>
            )}
            {page?.cached && (
              <p className="muted">Keine Verbindung: Das ist die Fassung, die zuletzt geladen wurde.</p>
            )}
            {page && (
              <div className="help-markdown">
                <Markdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeHeadingIds]} components={components}>
                  {page.text}
                </Markdown>
              </div>
            )}
          </div>
        </div>
      </div>
    </Modal>
  );
}
