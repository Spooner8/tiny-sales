import NoSleep from "nosleep.js";
import { useEffect, useRef, useState } from "react";

import { ApiError, displayApi, forgetToken, getToken, pair } from "./api";
import type { DisplaySession } from "./api";
import { formatChf, formatItemPrice } from "../lib/money/change";
import type { CustomerDisplayPayment, CustomerDisplayState } from "../types/customerDisplay";

const RETRY_MS = 3000;

type Phase =
  | { kind: "loading" }
  | { kind: "ready" }
  /** Not (any more) connected: it must be connected anew at the till. */
  | { kind: "ended"; message: string };

function pairingSecret(): string | null {
  return new URLSearchParams(window.location.hash.slice(1)).get("pair");
}

/** The code works once: a reload must not use it again. */
function forgetPairingSecret() {
  if (window.location.hash) window.history.replaceState(null, "", window.location.pathname);
}

/**
 * Keeps the screen on (and from dimming) while the display is shown. The
 * browser's own wake lock needs an encrypted page, which the till's page
 * isn't; NoSleep then plays a tiny silent video in a loop instead, which
 * keeps the screen on just as well. Browsers start it only on a tap.
 */
function useKeepAwake(): boolean {
  const [noSleep] = useState(() => new NoSleep());
  const [awake, setAwake] = useState(false);

  useEffect(() => {
    const keepAwake = () => {
      if (noSleep.isEnabled) return;
      noSleep
        .enable()
        .then(() => setAwake(noSleep.isEnabled))
        .catch(() => setAwake(false));
    };
    // Back from the background the video may have stopped: start it again,
    // or ask for a tap if the browser wants one.
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      noSleep.disable();
      setAwake(false);
      keepAwake();
    };
    document.addEventListener("pointerdown", keepAwake);
    document.addEventListener("visibilitychange", onVisible);
    keepAwake();
    return () => {
      document.removeEventListener("pointerdown", keepAwake);
      document.removeEventListener("visibilitychange", onVisible);
      noSleep.disable();
    };
  }, [noSleep]);

  return awake;
}

export function DisplayApp() {
  const awake = useKeepAwake();
  const [phase, setPhase] = useState<Phase>({ kind: "loading" });
  const [session, setSession] = useState<DisplaySession | null>(null);
  const [state, setState] = useState<CustomerDisplayState | null>(null);
  const [offline, setOffline] = useState(false);

  // Connect with the code of the scanned QR code, or carry on as before.
  useEffect(() => {
    const secret = pairingSecret();
    const connect = async () => {
      // A scanned code always connects anew, also over an old connection.
      if (secret) await pair(secret);
      forgetPairingSecret();
      if (!getToken()) throw new ApiError("An der Kasse «Kundendisplay» wählen und den QR-Code scannen.", 401);
      setSession(await displayApi.session());
      setPhase({ kind: "ready" });
    };
    connect().catch((err) => {
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
        forgetToken();
        setPhase({ kind: "ended", message: err.message });
      } else {
        // The till is away for the moment: the loop below keeps trying.
        setPhase({ kind: "ready" });
        setOffline(true);
      }
    });
  }, []);

  // Asks the till what to show, over and over; each answer comes as soon as it changes.
  useEffect(() => {
    if (phase.kind !== "ready") return;
    let stopped = false;
    let version = 0;
    let haveSession = session !== null;
    const loop = async () => {
      while (!stopped) {
        try {
          if (!haveSession) {
            setSession(await displayApi.session());
            haveSession = true;
          }
          const update = await displayApi.nextState(version);
          if (stopped) return;
          version = update.version;
          setState(update.state);
          setOffline(false);
        } catch (err) {
          if (stopped) return;
          if (err instanceof ApiError && err.status === 401) {
            forgetToken();
            setPhase({ kind: "ended", message: err.message });
            return;
          }
          setOffline(true);
          await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
        }
      }
    };
    void loop();
    return () => {
      stopped = true;
    };
  }, [phase.kind]);

  if (phase.kind === "loading") return <main className="d-screen d-center">Wird verbunden...</main>;
  if (phase.kind === "ended") {
    return (
      <main className="d-screen d-center">
        <h1>Kundendisplay nicht verbunden</h1>
        <p>{phase.message}</p>
      </main>
    );
  }

  return (
    <main className="d-screen">
      {state?.kind === "sale" ? (
        <SaleView state={state} session={session} />
      ) : state?.kind === "done" ? (
        <DoneView state={state} session={session} />
      ) : (
        <IdleView session={session} />
      )}
      {offline && <div className="d-offline">Verbindung zur Kasse unterbrochen…</div>}
      {!awake && <div className="d-wake">Einmal antippen, damit der Bildschirm an bleibt</div>}
      <FullscreenButton />
    </main>
  );
}

function Logo({ session }: { session: DisplaySession | null }) {
  if (session?.logo) return <img className="d-logo" src={session.logo} alt={session.shopName} />;
  return <div className="d-shop-name">{session?.shopName ?? ""}</div>;
}

function IdleView({ session }: { session: DisplaySession | null }) {
  return (
    <div className="d-center d-idle">
      <Logo session={session} />
      <p className="d-welcome">Herzlich willkommen</p>
    </div>
  );
}

function PaymentLines({ payment }: { payment: CustomerDisplayPayment }) {
  return (
    <dl className="d-payment">
      <dt>Bezahlt mit</dt>
      <dd>{payment.methodLabel}</dd>
      {payment.givenCents !== null && (
        <>
          <dt>Gegeben</dt>
          <dd>{formatChf(payment.givenCents)}</dd>
        </>
      )}
      {payment.changeCents !== null && payment.changeCents > 0 && (
        <>
          <dt className="d-change">Rückgeld</dt>
          <dd className="d-change">{formatChf(payment.changeCents)}</dd>
        </>
      )}
    </dl>
  );
}

function SaleView({
  state,
  session,
}: {
  state: Extract<CustomerDisplayState, { kind: "sale" }>;
  session: DisplaySession | null;
}) {
  const listRef = useRef<HTMLUListElement>(null);
  // The article just added is at the end: keep it in view.
  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: "smooth" });
  }, [state.lines.length]);

  return (
    <div className="d-sale">
      <header className="d-header">
        <Logo session={session} />
      </header>
      <ul className="d-lines" ref={listRef}>
        {state.lines.map((line, index) => (
          <li key={index} className="d-line">
            <div className="d-line-text">
              <span className="d-line-name">{line.name}</span>
              <span className="d-muted">
                {line.quantity} × {formatItemPrice(line.unitPriceCents)}
                {line.note && ` (${line.note})`}
              </span>
              {line.detail && <span className="d-line-detail">{line.detail}</span>}
            </div>
            <span className="d-line-total">{formatItemPrice(line.totalCents)}</span>
          </li>
        ))}
      </ul>
      <footer className="d-totals">
        {state.discountCents > 0 && (
          <>
            <div className="d-row d-muted">
              <span>Zwischensumme</span>
              <span>{formatChf(state.subtotalCents)}</span>
            </div>
            <div className="d-row d-muted">
              <span>{state.discountLabel ?? "Rabatt"}</span>
              <span>−{formatChf(state.discountCents)}</span>
            </div>
          </>
        )}
        <div className="d-row d-total">
          <span>Total CHF</span>
          <span>{formatChf(state.totalCents)}</span>
        </div>
        {state.payment && <PaymentLines payment={state.payment} />}
      </footer>
    </div>
  );
}

function DoneView({
  state,
  session,
}: {
  state: Extract<CustomerDisplayState, { kind: "done" }>;
  session: DisplaySession | null;
}) {
  return (
    <div className="d-center d-done">
      <Logo session={session} />
      <p className="d-thanks">{session?.thanks || "Vielen Dank für Ihren Einkauf!"}</p>
      <div className="d-row d-total">
        <span>Total CHF</span>
        <span>{formatChf(state.totalCents)}</span>
      </div>
      <PaymentLines payment={state.payment} />
    </div>
  );
}

/** Browsers only go full screen on a tap. */
function FullscreenButton() {
  const [fullscreen, setFullscreen] = useState(Boolean(document.fullscreenElement));
  useEffect(() => {
    const onChange = () => setFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);
  if (fullscreen || !document.documentElement.requestFullscreen) return null;
  return (
    <button
      type="button"
      className="d-fullscreen"
      onClick={() => void document.documentElement.requestFullscreen().catch(() => undefined)}
    >
      Vollbild
    </button>
  );
}
