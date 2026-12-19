import { Pencil } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ChangeEvent, FormEvent, TextareaHTMLAttributes } from "react";

import { ApiError, forgetToken, getToken, pair, phoneApi } from "./api";
import type { PhoneArticle, PhonePayStatus, PhoneSaleSent, PhoneSession } from "./api";
import { addToCart, EMPTY_CART, loadCart, saveCart, setNote, setNotePreset, setQuantity } from "./cart";
import type { Cart } from "./cart";
import { readQrCode } from "./scan";
import { forgetReturn, isAndroid, loadPayment, returnedStatus, returnedTxCode, savePayment, sumUpLink } from "./tapToPay";
import type { PendingPayment } from "./tapToPay";
import { findArticleByCode, matchesArticleSearch } from "../lib/articleCode";
import { formatChf } from "../lib/money/change";
import { formatPercent } from "../lib/money/discount";

/** Articles are fetched again this often, so stock and prices stay current. */
const REFRESH_MS = 60_000;
/** Characters of a scanned code shown in a message; any QR code can be scanned, e.g. a long web address. */
const SHOWN_CODE_LENGTH = 24;
/** As in src-tauri/src/features/devices/phone.rs. */
const MAX_NOTE_LENGTH = 200;
/** After the SumUp app returned: how often, and how far apart, the till is asked whether SumUp has the payment. */
const SETTLE_ATTEMPTS = 8;
const SETTLE_WAIT_MS = 2500;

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
  // Only problems: what was added shows in the list itself.
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<PhoneSaleSent | null>(null);
  // A card payment handed over to the SumUp app, until the till has seen it paid (or it is given up).
  const [payment, setPayment] = useState<PendingPayment | null>(loadPayment);
  const [payNotice, setPayNotice] = useState<{ text: string; error: boolean } | null>(null);
  const checkingRef = useRef(false);
  const settlingRef = useRef(false);
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState("");
  // Articles whose empty note field was opened; a note that has been entered always shows.
  const [openNotes, setOpenNotes] = useState<ReadonlySet<number>>(new Set());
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
    setProblem(err instanceof Error ? err.message : String(err));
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
    setProblem(null);
  }

  /** Whether the code was an article, which is added; otherwise says so. */
  function addByCode(code: string, list: PhoneArticle[]): boolean {
    const article = findArticleByCode(list, code);
    if (article) {
      addArticle(article);
      return true;
    } else {
      const shown = code.length > SHOWN_CODE_LENGTH ? `${code.slice(0, SHOWN_CODE_LENGTH)}…` : code;
      setProblem(`«${shown}» ist keine Artikelnummer dieser Kasse oder der Artikel ist nicht verkäuflich.`);
      return false;
    }
  }

  function closeSearch() {
    setSearching(false);
    setQuery("");
  }

  /** Picked from the search results: the search is done. */
  function addFromSearch(article: PhoneArticle) {
    addArticle(article);
    closeSearch();
  }

  async function handlePhoto(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setBusy(true);
    setProblem(null);
    try {
      const [code, fresh] = await Promise.all([readQrCode(file), refresh()]);
      if (!code) {
        setProblem(
          "Kein QR-Code erkannt. Bitte mit etwa 20 cm Abstand fotografieren: Der Code darf klein sein, muss aber scharf sein. Zu nah stellt die Kamera nicht scharf.",
        );
      } else {
        addByCode(code, fresh ?? articlesRef.current);
      }
    } catch (err) {
      handleFailure(err);
    } finally {
      setBusy(false);
    }
  }

  function clearPayment() {
    savePayment(null);
    setPayment(null);
  }

  /**
   * The till asks SumUp whether the sale was paid, and books it. "quiet": when the page comes back, says
   * little. "manual": the person asked. "abandon": the person gives the payment up, which only goes if
   * SumUp has no payment for it.
   */
  async function checkPayment(
    pending: PendingPayment,
    mode: "quiet" | "manual" | "abandon",
    txCode: string | null = returnedTxCode(),
  ): Promise<PhonePayStatus | null> {
    // Another tab of this page (the SumUp app often returns in a new one) has settled it meanwhile.
    if (loadPayment()?.paymentId !== pending.paymentId) {
      setPayment(null);
      // Settled in another tab, which also emptied the cart.
      setCartState(loadCart());
      return null;
    }
    if (mode === "quiet") {
      if (checkingRef.current) return null;
    } else {
      // The person pressed a button while a check of the page itself runs: wait for it instead of ignoring the press.
      while (checkingRef.current) await new Promise((resolve) => window.setTimeout(resolve, 150));
    }
    checkingRef.current = true;
    if (mode !== "quiet") setBusy(true);
    try {
      const result = await phoneApi.checkCardPayment(pending.paymentId, pending.sale, txCode);
      const amount = `CHF ${formatChf(result.totalCents ?? pending.totalCents)}`;
      if (result.status === "paid" || result.status === "closed") {
        // Booked: the sale is done, the cart is empty.
        clearPayment();
        updateCart(() => EMPTY_CART);
        setOpenNotes(new Set());
        setPayNotice({
          text:
            result.status === "paid"
              ? `Bezahlt: ${amount}. Der Verkauf ist gebucht, ohne Beleg.`
              : `Die Zahlung über ${amount} ist schon gebucht.`,
          error: false,
        });
      } else if (result.status === "pending" && mode !== "abandon") {
        if (mode === "manual") setPayNotice({ text: "SumUp bearbeitet die Zahlung noch. Bitte gleich nochmals prüfen, oder «Abbrechen».", error: false });
      } else if (
        mode === "abandon" &&
        result.status === "pending" &&
        !window.confirm(
          "SumUp meldet die Zahlung noch als offen (z.B. nach einem Abbruch in der SumUp-App). Wirklich abbrechen? Hat der Kunde schon bezahlt, wird nichts gebucht.",
        )
      ) {
        // Stays as it is.
      } else if (mode === "abandon") {
        // Failed or unknown at SumUp: nothing was charged. The sale stays open at the till.
        clearPayment();
        setPayNotice({ text: "Nicht bezahlt. Der Verkauf ist noch auf dem Handy: ändern oder nochmals bezahlen.", error: false });
      } else if (result.status === "failed") {
        // Kept: SumUp may report an earlier declined try while a later one went through, so nothing is dropped on its say-so.
        setPayNotice({
          text: "SumUp meldet die Zahlung als nicht ausgeführt. Nochmals mit SumUp bezahlen, oder «Abbrechen» wählen.",
          error: true,
        });
      } else if (mode === "manual") {
        setPayNotice({ text: "SumUp meldet noch keine Zahlung. Zuerst mit SumUp bezahlen, dann hier prüfen.", error: false });
      }
      return result.status;
    } catch (err) {
      handleFailure(err);
      return null;
    } finally {
      checkingRef.current = false;
      if (mode !== "quiet") setBusy(false);
    }
  }

  /**
   * Back from the SumUp app (or the page shown again): finds out by itself how the payment ended. SumUp may
   * list a payment a moment after the app returned, so it asks a few times. Only if that fails, the person
   * is left to press "Zahlung prüfen".
   */
  async function settlePayment(pending: PendingPayment) {
    if (settlingRef.current) return;
    settlingRef.current = true;
    try {
      // Read once: the first answer is the one that may forget the address.
      const txCode = returnedTxCode();
      const returned = returnedStatus();
      const cancelled = returned !== null && returned !== "success";
      for (let attempt = 0; attempt < (cancelled ? 2 : SETTLE_ATTEMPTS); attempt++) {
        if (attempt > 0) await new Promise((resolve) => window.setTimeout(resolve, SETTLE_WAIT_MS));
        const status = await checkPayment(pending, "quiet", txCode);
        if (status === null) return;
        if (status !== "notFound" && status !== "pending") {
          if (loadPayment() === null) forgetReturn();
          return;
        }
      }
      if (cancelled) {
        // The SumUp app says it didn't happen and SumUp has nothing: given up, the sale stays at the till.
        await checkPayment(pending, "abandon", txCode);
        if (loadPayment() === null) forgetReturn();
      } else if (returned === "success") {
        setPayNotice({
          text: "Die SumUp-App meldet die Zahlung, SumUp hat sie aber noch nicht bestätigt. Bitte gleich «Zahlung prüfen».",
          error: true,
        });
      }
    } finally {
      settlingRef.current = false;
    }
  }

  // Back from the SumUp app: finish by itself.
  useEffect(() => {
    if (phase.kind !== "ready" || !payment) return;
    void settlePayment(payment);
    const onVisible = () => document.visibilityState === "visible" && void settlePayment(payment);
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase.kind, payment?.paymentId]);

  function saleInput() {
    return {
      label: cart.label.trim() || null,
      items: cart.items.map(({ articleId, quantity, note, notePreset }) => ({
        articleId,
        quantity,
        note: note.trim() || null,
        notePreset: notePreset || null,
      })),
    };
  }

  async function handlePay() {
    setBusy(true);
    setProblem(null);
    setPayNotice(null);
    try {
      // The till says what to charge and names the payment. The sale stays here until it is paid.
      const input = saleInput();
      const pending: PendingPayment = { ...(await phoneApi.prepareCardPayment(input)), sale: input };
      savePayment(pending);
      setPayment(pending);
      setSent(null);
      setSearching(false);
      setQuery("");
      // Straight to the SumUp app. If the phone doesn't follow, the button below does the same.
      if (!isAndroid() || pending.appId) window.location.href = sumUpLink(pending);
    } catch (err) {
      handleFailure(err);
    } finally {
      setBusy(false);
    }
  }

  function handleSearchSubmit(event: FormEvent) {
    event.preventDefault();
    if (query.trim() && addByCode(query, articles)) closeSearch();
  }

  async function handleSend() {
    setBusy(true);
    setProblem(null);
    try {
      const result = await phoneApi.sendSale(saleInput());
      setSent(result);
      updateCart(() => EMPTY_CART);
      setOpenNotes(new Set());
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

  return (
    <main className="m-page">
      <header className="m-header">
        <strong>{session?.shopName ?? "Tiny Sales"}</strong>
        <span className="m-muted">{session?.deviceName}</span>
      </header>

      {payNotice && <div className={payNotice.error ? "m-notice m-error" : "m-success"}>{payNotice.text}</div>}

      {payment && (
        <section className="m-pay">
          <strong>
            {payment.title}: CHF {formatChf(payment.totalCents)}
          </strong>
          {isAndroid() && !payment.appId ? (
            <p className="m-notice m-error">
              An der Kasse fehlt die App-ID des Affiliate-Keys (Einstellungen → System → Kartenterminal).
            </p>
          ) : (
            <a className="m-button m-primary m-wide" href={sumUpLink(payment)}>
              Mit SumUp bezahlen
            </a>
          )}
          <button type="button" className="m-button m-wide" disabled={busy} onClick={() => void checkPayment(payment, "manual")}>
            Zahlung prüfen
          </button>
          <button type="button" className="m-button m-small" disabled={busy} onClick={() => void checkPayment(payment, "abandon")}>
            Abbrechen: Verkauf ändern
          </button>
          <p className="m-muted m-small-text">
            Die SumUp-App öffnet sich, der Kunde hält die Karte ans Handy. Danach zurück hierher: die Kasse fragt bei SumUp
            nach und bucht den Verkauf ohne Beleg. Bis dahin bleibt er hier auf dem Handy; «Abbrechen» gibt ihn zum Ändern frei.
          </p>
        </section>
      )}

      {sent && (
        <div className="m-success">
          Gesendet als «{sent.title}». Der Verkauf ist an allen Kassen bereit.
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

      <div className="m-actions" inert={payment !== null}>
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
        <form className="m-search" onSubmit={handleSearchSubmit} inert={payment !== null}>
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
                  <button type="button" onClick={() => addFromSearch(article)}>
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

      {problem && <p className="m-notice m-error">{problem}</p>}

      <ul className="m-cart" inert={payment !== null}>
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
          const noteShown = item.note !== "" || item.notePreset !== "" || openNotes.has(item.articleId);
          const presets = [...(session?.notePresets ?? [])].sort((a, b) => a.localeCompare(b, "de", { sensitivity: "base" }));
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
                {!noteShown && (
                  <button
                    type="button"
                    className="m-note-button"
                    onClick={() => setOpenNotes((open) => new Set(open).add(item.articleId))}
                  >
                    <Pencil size={14} /> Zusatzinfo
                  </button>
                )}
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
              {noteShown && presets.length + (item.notePreset ? 1 : 0) > 0 && (
                <select
                  className="m-note"
                  value={item.notePreset}
                  onChange={(e) => {
                    const notePreset = e.target.value;
                    updateCart((current) => setNotePreset(current, item.articleId, notePreset));
                  }}
                  aria-label={`Zusatztext zu ${article.name}`}
                >
                  <option value="">– kein Text –</option>
                  {/* Removed or deactivated at the till since: still what was picked. */}
                  {item.notePreset && !presets.includes(item.notePreset) && (
                    <option value={item.notePreset}>{item.notePreset}</option>
                  )}
                  {presets.map((text) => (
                    <option key={text} value={text}>
                      {text}
                    </option>
                  ))}
                </select>
              )}
              {noteShown && (
                <AutoGrowNote
                  className="m-note"
                  value={item.note}
                  maxLength={MAX_NOTE_LENGTH}
                  // To type right away, but not when the page is opened with a note already there.
                  autoFocus={item.note === "" && item.notePreset === ""}
                  // Stays open when its text is deleted again.
                  onFocus={() => setOpenNotes((open) => new Set(open).add(item.articleId))}
                  onChange={(e) => {
                    const note = e.target.value;
                    updateCart((current) => setNote(current, item.articleId, note));
                  }}
                  placeholder="Zusatzinfo, z.B. Name zum Bedrucken"
                  aria-label={`Zusatzinfo zu ${article.name}`}
                />
              )}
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
        <button
          type="button"
          className="m-button m-primary m-wide"
          disabled={busy || cart.items.length === 0 || payment !== null}
          onClick={() => void handleSend()}
        >
          An Kasse senden
        </button>
        {session?.tapToPay && (
          <button
            type="button"
            className="m-button m-wide"
            disabled={busy || cart.items.length === 0 || payment !== null}
            onClick={() => void handlePay()}
          >
            Hier bezahlen
          </button>
        )}
        {articlesAt && (
          <p className="m-muted m-center m-small-text">
            Bestände von {articlesAt.toLocaleTimeString("de-CH", { hour: "2-digit", minute: "2-digit" })}
          </p>
        )}
      </footer>
    </main>
  );
}

/** A text field one line high that grows as soon as the text needs more. */
function AutoGrowNote(props: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const field = ref.current;
    if (!field) return;
    field.style.height = "0px";
    field.style.height = `${field.scrollHeight}px`;
  }, [props.value]);
  return (
    <textarea
      ref={ref}
      rows={1}
      {...props}
    />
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
