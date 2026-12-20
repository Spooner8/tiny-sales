import { useRouterState } from "@tanstack/react-router";
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";

import { topicForPath } from "../../../lib/help/topics";
import type { HelpTopic } from "../../../lib/help/wiki";
import { HelpDialog } from "./HelpDialog";

interface HelpApi {
  /** Opens the help at the page for what is on screen, or at the given topic. */
  open: (topic?: HelpTopic) => void;
  /** A window or panel says which help belongs to it, while it is shown. */
  register: (topic: HelpTopic) => () => void;
}

const HelpContext = createContext<HelpApi | null>(null);

export function useHelp(): Pick<HelpApi, "open"> {
  return useContext(HelpContext) ?? { open: () => {} };
}

/** While the component is mounted (and `topic` is set), F1 opens this topic instead of the page's. */
export function useHelpTopic(topic: HelpTopic | null) {
  const help = useContext(HelpContext);
  const page = topic?.page;
  const anchor = topic?.anchor;
  useEffect(() => {
    if (!help || page === undefined) return;
    return help.register({ page, anchor });
  }, [help, page, anchor]);
}

/** Shows the help on F1 and from the menu, over whatever page is open. */
export function HelpProvider({ children }: { children: ReactNode }) {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const [shown, setShown] = useState<(HelpTopic & { nonce: number }) | null>(null);
  const registered = useRef<HelpTopic[]>([]);
  const pathnameRef = useRef(pathname);
  pathnameRef.current = pathname;
  const isShown = shown !== null;

  const open = useCallback((topic?: HelpTopic) => {
    const target = topic ?? registered.current[registered.current.length - 1] ?? topicForPath(pathnameRef.current);
    setShown({ ...target, nonce: Date.now() });
  }, []);

  const register = useCallback((topic: HelpTopic) => {
    registered.current.push(topic);
    return () => {
      const index = registered.current.indexOf(topic);
      if (index >= 0) registered.current.splice(index, 1);
    };
  }, []);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "F1") return;
      event.preventDefault();
      if (isShown) setShown(null);
      else open();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isShown, open]);

  return (
    <HelpContext.Provider value={{ open, register }}>
      {children}
      <HelpDialog topic={shown} onClose={() => setShown(null)} />
    </HelpContext.Provider>
  );
}
