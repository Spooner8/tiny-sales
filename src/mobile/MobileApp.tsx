import { useCallback, useEffect, useRef, useState } from "react";
import type { ChangeEvent, FormEvent } from "react";

import { ApiError, forgetToken, getToken, pair, phoneApi } from "./api";
import type { PhoneArticle, PhoneSaleSent, PhoneSession } from "./api";
import { addToCart, EMPTY_CART, loadCart, saveCart, setQuantity } from "./cart";
import type { Cart } from "./cart";
import { readQrCode } from "./scan";
import { findArticleByCode, matchesArticleSearch } from "../lib/articleCode";
import { formatChf } from "../lib/money/change";
import { formatPercent } from "../lib/money/discount";

/** Articles are fetched again this often, so stock and prices stay current. */
const REFRESH_MS = 60_000;
const MAIN_TILL_ID = "main";

type Phase =
  | { kind: "loading" }
  | { kind: "pair"; secret: string }
  | { kind: "ready" }
  /** Not (any more) connected: the QR code must be scanned again. */
  | { kind: "ended"; message: string };

function pairingSecret(): string | null {
  return new URLSearchParams(window.location.hash.slice(1)).get("pair");
}

/** The secret is used once; a reload must not connect the phone a second time. */
function forgetPairingSecret() {
  if (window.location.hash) window.history.replaceState(null, "", window.location.pathname);
}

function defaultDeviceName(): string {
  const agent = navigator.userAgent;
  if (/iPhone/.test(agent)) return "iPhone";
  if (/iPad/.test(agent)) return "iPad";
  if (/Android/.test(agent)) return "Android-Handy";
  return "Handy";
}

function available(article: PhoneArticle): number {
  return article.stock - article.reserved;
}

export function MobileApp() {
  const [phase, setPhase] = useState<Phase>({ kind: "loading" });
  const [session, setSession] = useState<PhoneSession | null>(null);
  const [articles, setArticles] = useState<PhoneArticle[]>([]);
  const [articlesAt, setArticlesAt] = useState<Date | null>(null);
  const [cart, setCartState] = useState<Cart>(loadCart);
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<PhoneSaleSent | null>(null);
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState("");
  // The latest list, for a scan that arrives while a refresh runs.
  const articlesRef = useRef<PhoneArticle[]>([]);

  /** Changes the cart as it is now, also after waiting for a photo or the till. */
  function updateCart(change: (current: Cart) => Cart) {
    setCartState((current) => {
      const next = change(current);
      saveCart(next);
      return next;
    });
  }

  const handleFailure = useCallback((err: unknown) => {
    if (err instanceof ApiError && err.status === 401) {
      forgetToken();
      setPhase({ kind: "ended", message: err.message });
      return;
    }
    setNotice({ text: err instanceof Error ? err.message : String(err), error: true });
  }, []);

  const refresh = useCallback(async (): Promise<PhoneArticle[] | null> => {
    try {
      const [nextSession, nextArticles] = await Promise.all([phoneApi.session(), phoneApi.articles()]);
      setSession(nextSession);
      setArticles(nextArticles);
      articlesRef.current = nextArticles;
      setArticlesAt(new Date());
      return nextArticles;
    } catch (err) {
      handleFailure(err);
      return null;
    }
  }, [handleFailure]);

  // Connected before (also after closing the page): carry on; otherwise
  // connect with the secret of the scanned QR code.
  useEffect(() => {
    const secret = pairingSecret();
    if (!getToken()) {
      setPhase(
        secret
          ? { kind: "pair", secret }
          : { kind: "ended", message: "Bitte den QR-Code an der Kasse unter «Handy verbinden» scannen." },
      );
      return;
    }
    void phoneApi
      .session()
      .then(() => {
        forgetPairingSecret();
        setPhase({ kind: "ready" });
      })
      .catch((err) => {
        if (err instanceof ApiError && err.status === 401) {
          forgetToken();
          setPhase(secret ? { kind: "pair", secret } : { kind: "ended", message: err.message });
        } else {
          // The till is away for the moment; the cart stays.
          setPhase({ kind: "ready" });
          handleFailure(err);
        }
      });
  }, [handleFailure]);

  useEffect(() => {
    if (phase.kind !== "ready") return;
    void refresh();
    const timer = window.setInterval(() => void refresh(), REFRESH_MS);
    // Back from the pocket: show the current stock at once.
    const onVisible = () => document.visibilityState === "visible" && void refresh();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [phase.kind, refresh]);

  function addArticle(article: PhoneArticle) {
    updateCart((current) => addToCart(current, article.id));
    setSent(null);
    setNotice({ text: `«${article.name}» hinzugefügt`, error: false });
  }

  function addByCode(code: string, list: PhoneArticle[]) {
    const article = findArticleByCode(list, code);
    if (article) addArticle(article);
    else setNotice({ text: `Art-Nr. «${code}» nicht gefunden oder an der Kasse nicht verkäuflich`, error: true });
  }

  async function handlePhoto(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setBusy(true);
    setNotice(null);
    try {
      const [code, fresh] = await Promise.all([readQrCode(file), refresh()]);
      if (!code) {
        setNotice({ text: "Kein QR-Code erkannt. Bitte näher und scharf fotografieren.", error: true });
      } else {
        addByCode(code, fresh ?? articlesRef.current);
      }
    } catch (err) {
      handleFailure(err);
    } finally {
      setBusy(false);
    }
  }

  function handleSearchSubmit(event: FormEvent) {
    event.preventDefault();
    if (query.trim()) addByCode(query, articles);
  }

  async function handleSend() {
    setBusy(true);
    setNotice(null);
    try {
      const tillId = session?.tills.some((till) => till.id === cart.tillId) ? cart.tillId : null;
      const result = await phoneApi.sendSale({
        label: cart.label.trim() || null,
        items: cart.items.map(({ articleId, quantity }) => ({ articleId, quantity })),
        tillId,
      });
      setSent(result);
      updateCart((current) => ({ ...EMPTY_CART, tillId: current.tillId }));
      setSearching(false);
      setQuery("");
      void refresh();
    } catch (err) {
      handleFailure(err);
    } finally {
      setBusy(false);
    }
  }

  if (phase.kind === "loading") return <main className="m-page m-center">Wird verbunden...</main>;
  if (phase.kind === "pair") return <PairScreen secret={phase.secret} onPaired={() => setPhase({ kind: "ready" })} />;
  if (phase.kind === "ended") {
    return (
      <main className="m-page m-center">
        <h1>Nicht verbunden</h1>
        <p>{phase.message}</p>
        {cart.items.length > 0 && <p className="m-muted">Der erfasste Verkauf bleibt auf dem Handy gespeichert.</p>}
      </main>
    );
  }

  const byId = new Map(articles.map((article) => [article.id, article]));
  const totalCents = cart.items.reduce(
    (sum, item) => sum + (byId.get(item.articleId)?.salePriceCents ?? 0) * item.quantity,
    0,
  );
  const itemCount = cart.items.reduce((sum, item) => sum + item.quantity, 0);
  const results = searching && query.trim() ? articles.filter((a) => matchesArticleSearch(a, query)).slice(0, 20) : [];
  const tills = session?.tills ?? [];
  const tillId = tills.some((till) => till.id === cart.tillId) ? cart.tillId : MAIN_TILL_ID;

  return (
    <main className="m-page">
      <header className="m-header">
        <strong>{session?.shopName ?? "Tiny Sales"}</strong>
        <span className="m-muted">{session?.deviceName}</span>
      </header>

      {sent && (
        <div className="m-success">
          Gesendet an «{sent.tillName}» als «{sent.title}». Dort abschliessen.
        </div>
      )}

      <label className="m-field">
        <span>Bezeichnung (z.B. Kundenname)</span>
        <input
          value={cart.label}
          maxLength={60}
          onChange={(e) => {
            const label = e.target.value;
            updateCart((current) => ({ ...current, label }));
          }}
          placeholder="optional"
        />
      </label>

      <div className="m-actions">
        <label className={`m-button m-primary${busy ? " m-disabled" : ""}`}>
          {busy ? "Wird gelesen..." : "Artikel scannen"}
          <input
            type="file"
            accept="image/*"
            capture="environment"
            className="m-hidden"
            disabled={busy}
            onChange={(e) => void handlePhoto(e)}
          />
        </label>
        <button type="button" className="m-button" onClick={() => setSearching(!searching)}>
          {searching ? "Suche schliessen" : "Nummer / Name eingeben"}
        </button>
      </div>

      {searching && (
        <form className="m-search" onSubmit={handleSearchSubmit}>
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Art-Nr. oder Name"
            enterKeyHint="search"
          />
          {results.length > 0 && (
            <ul className="m-results">
              {results.map((article) => (
                <li key={article.id}>
                  <button type="button" onClick={() => addArticle(article)}>
                    <span>{article.name}</span>
                    <span className="m-muted">
                      {article.code} · CHF {formatChf(article.salePriceCents)} · verfügbar {available(article)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </form>
      )}

      {notice && <p className={notice.error ? "m-notice m-error" : "m-notice"}>{notice.text}</p>}

      <ul className="m-cart">
        {cart.items.map((item) => {
          const article = byId.get(item.articleId);
          if (!article) {
            return (
              <li key={item.articleId} className="m-line">
                <div className="m-line-text">
                  <strong>Artikel nicht mehr verfügbar</strong>
                </div>
                <button type="button" className="m-button m-small" onClick={() => updateCart((current) => setQuantity(current, item.articleId, 0))}>
                  Entfernen
                </button>
              </li>
            );
          }
          const free = available(article);
          return (
            <li key={item.articleId} className="m-line">
              <div className="m-line-text">
                <strong>{article.name}</strong>
                <span className="m-muted">
                  Art-Nr. {article.code} · CHF {formatChf(article.salePriceCents)}
                  {article.discountPercent > 0 &&
                    ` (Aktion −${formatPercent(article.discountPercent)}, statt ${formatChf(article.totalPriceCents)})`}
                </span>
                <span className={item.quantity > free ? "m-stock m-error" : "m-stock m-muted"}>
                  Bestand {article.stock}
                  {article.reserved > 0 && `, davon ${article.reserved} in offenen Verkäufen`}
                  {item.quantity > free && ` – nur ${Math.max(free, 0)} verfügbar`}
                </span>
              </div>
              <div className="m-line-side">
                <div className="m-stepper">
                  <button
                    type="button"
                    aria-label="Eins weniger"
                    onClick={() => updateCart((current) => setQuantity(current, item.articleId, item.quantity - 1))}
                  >
                    −
                  </button>
                  <span>{item.quantity}</span>
                  <button
                    type="button"
                    aria-label="Eins mehr"
                    onClick={() => updateCart((current) => setQuantity(current, item.articleId, item.quantity + 1))}
                  >
                    +
                  </button>
                </div>
                <span className="m-line-total">{formatChf(article.salePriceCents * item.quantity)}</span>
              </div>
            </li>
          );
        })}
      </ul>
      {cart.items.length === 0 && !sent && <p className="m-muted m-center">Noch keine Artikel. Etikett scannen.</p>}

      <footer className="m-footer">
        <div className="m-total">
          <span>
            Total ({itemCount} Artikel)
            <small className="m-muted">Rabatte an der Kasse</small>
          </span>
          <strong>CHF {formatChf(totalCents)}</strong>
        </div>
        {tills.length > 1 && (
          <label className="m-field m-inline">
            <span>An Kasse</span>
            <select value={tillId ?? MAIN_TILL_ID} onChange={(e) => {
                const id = e.target.value;
                updateCart((current) => ({ ...current, tillId: id }));
              }}>
              {tills.map((till) => (
                <option key={till.id} value={till.id}>
                  {till.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <button
          type="button"
          className="m-button m-primary m-wide"
          disabled={busy || cart.items.length === 0}
          onClick={() => void handleSend()}
        >
          An Kasse senden
        </button>
        {articlesAt && (
          <p className="m-muted m-center m-small-text">
            Bestände von {articlesAt.toLocaleTimeString("de-CH", { hour: "2-digit", minute: "2-digit" })}
          </p>
        )}
      </footer>
    </main>
  );
}

function PairScreen({ secret, onPaired }: { secret: string; onPaired: () => void }) {
  const [name, setName] = useState(defaultDeviceName);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await pair(secret, name);
      forgetPairingSecret();
      onPaired();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="m-page m-center">
      <h1>Mit der Kasse verbinden</h1>
      <form className="m-pair" onSubmit={(e) => void handleSubmit(e)}>
        <label className="m-field">
          <span>Name dieses Handys (sieht man an der Kasse)</span>
          <input value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
        </label>
        {error && <p className="m-notice m-error">{error}</p>}
        <button type="submit" className="m-button m-primary m-wide" disabled={busy}>
          {busy ? "Wird verbunden..." : "Verbinden"}
        </button>
      </form>
      <p className="m-muted">
        Die Verbindung bleibt, auch wenn die Seite geschlossen wird, bis die Kasse sie trennt oder 12 Stunden nichts
        gesendet wurde.
      </p>
    </main>
  );
}
