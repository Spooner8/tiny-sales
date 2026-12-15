import { useState } from "react";
import type { ReactNode } from "react";

import { Button } from "../../atoms/Button";
import { PageHeader } from "../../molecules/PageHeader";
import { applyPrintPageStyle } from "../../../lib/printPage";
import { withPrintTheme } from "../../../lib/theme";

export interface DocumentViewProps {
  title: string;
  backLabel: string;
  onBack: () => void;
  error?: string;
  /** The document, or null while it is loading. It calls `onReady` once its pages are final. */
  children: (onReady: () => void) => ReactNode;
}

/** An A4 document on screen, with the buttons to print it (also to a PDF from the print dialog) and to leave it. */
export function DocumentView({ title, backLabel, onBack, error, children }: DocumentViewProps) {
  // Fonts and logo loaded, pages laid out: what will be printed.
  const [ready, setReady] = useState(false);
  const content = children(() => setReady(true));

  async function print() {
    applyPrintPageStyle("@page { size: A4; margin: 0; }");
    await withPrintTheme(async () => window.print());
  }

  return (
    <section>
      <PageHeader
        title={title}
        action={
          <div className="page-header-actions">
            <Button type="button" disabled={!ready} onClick={() => void print()}>
              Drucken
            </Button>
            <Button type="button" variant="secondary" onClick={onBack}>
              {backLabel}
            </Button>
          </div>
        }
      />
      {error && <p className="field-error">{error}</p>}
      {!error && !content && <p>Wird geladen...</p>}
      {content}
    </section>
  );
}
