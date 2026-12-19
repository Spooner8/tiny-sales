import { Pencil } from "lucide-react";
import { Fragment, useState } from "react";

import { Badge } from "../../atoms/Badge";
import { Button } from "../../atoms/Button";
import { Select } from "../../atoms/Select";
import { AutoGrowTextarea } from "../../molecules/AutoGrowTextarea";
import { LineDiscountEditor } from "../../molecules/LineDiscountEditor";
import { LinePriceInput } from "../../molecules/LinePriceInput";
import { formatChf } from "../../../lib/money/change";
import type { LineDiscountDraft } from "../../../lib/money/discount";
import type { Article } from "../../../types/article";
import type { LineDiscount } from "../../../types/sale";

/** Stands for "no text" in the dropdown, whose empty value means nothing selected. */
const NO_PRESET = "__none__";

export interface CartLine {
  article: Article;
  quantity: number;
  discountDraft: LineDiscountDraft;
  /** The validated line discount (null if none or invalid). */
  discount: LineDiscount | null;
  discountError: string | null;
  /** Unit price after the article promotion and the line discount. */
  unitPriceCents: number;
  /** Quantity of this article held by other open sales. */
  reservedElsewhere: number;
  /** Extra information for the article, printed on all documents. */
  note: string;
  /** The text picked from the presets; empty for none. Together with `note` the extra information. */
  notePreset: string;
}

function StockHint({ line }: { line: CartLine }) {
  const { stock } = line.article;
  const available = Math.max(stock - line.reservedElsewhere, 0);
  if (line.reservedElsewhere > 0 && line.quantity > available) {
    return (
      <span className="cart-stock-hint cart-stock-hint-warning">
        Nur {available} verfügbar – {line.reservedElsewhere} von {stock} sind in anderen offenen Verkäufen reserviert
      </span>
    );
  }
  if (line.quantity > stock) {
    return (
      <span className="cart-stock-hint">
        Systembestand: {stock} – wird beim Abschluss auf die verkaufte Menge korrigiert
      </span>
    );
  }
  return null;
}

export interface CartProps {
  lines: CartLine[];
  onChangeQuantity: (articleId: number, quantity: number) => void;
  onChangeDiscount: (articleId: number, draft: LineDiscountDraft) => void;
  onChangeNote: (articleId: number, change: { note?: string; notePreset?: string }) => void;
  /** The texts to pick from before the typed note (Zusatztexte); none: no dropdown. */
  notePresets: string[];
  onRemove: (articleId: number) => void;
}

export function Cart({ lines, onChangeQuantity, onChangeDiscount, onChangeNote, notePresets, onRemove }: CartProps) {
  // Articles whose note field was opened with the pencil; a note that has
  // been entered always shows.
  const [openNotes, setOpenNotes] = useState<ReadonlySet<number>>(new Set());

  function setNoteOpen(articleId: number, open: boolean) {
    setOpenNotes((prev) => {
      const next = new Set(prev);
      if (open) next.add(articleId);
      else next.delete(articleId);
      return next;
    });
  }

  const subtotalCents = lines.reduce((sum, line) => sum + line.unitPriceCents * line.quantity, 0);

  if (lines.length === 0) {
    return <p className="muted">Warenkorb ist leer.</p>;
  }

  return (
    <div className="table-scroll">
      <table className="data-table cart-table">
        <thead>
          <tr>
            <th>Art-Nr.</th>
            <th>Interne Nr.</th>
            <th className="col-name">Name</th>
            <th>Einzelpreis</th>
            <th>Rabatt</th>
            <th>Menge</th>
            <th>Summe</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {lines.map((line) => {
            const noteShown = line.note !== "" || line.notePreset !== "" || openNotes.has(line.article.id);
            return (
              <Fragment key={line.article.id}>
                <tr className={noteShown ? "cart-row-with-note" : undefined}>
                  <td>{line.article.code}</td>
                  <td>{line.article.internalNumber ?? "–"}</td>
                  <td className="col-name">
                    {line.article.name}
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="cart-note-button"
                      title="Zusatzinfo zum Artikel"
                      aria-label={`Zusatzinfo zu ${line.article.name}`}
                      aria-expanded={noteShown}
                      onClick={() => {
                        // A field with a note stays open: clear it to get rid of the note.
                        if (line.note !== "" || line.notePreset !== "") {
                          document.getElementById(`cart-note-${line.article.id}`)?.focus();
                        }
                        else setNoteOpen(line.article.id, !noteShown);
                      }}
                    >
                      <Pencil size={14} />
                    </Button>
                    {line.article.discontinued && (
                      <>
                        {" "}
                        <Badge tone="warning">Auslaufend</Badge>
                      </>
                    )}
                    <StockHint line={line} />
                  </td>
                  <td>
                    <LinePriceInput
                      listPriceCents={line.article.totalPriceCents}
                      unitPriceCents={line.unitPriceCents}
                      articleDiscountPercent={line.article.discountPercent}
                      draft={line.discountDraft}
                      error={line.discountError}
                      onChange={(draft) => onChangeDiscount(line.article.id, draft)}
                    />
                  </td>
                  <td>
                    <LineDiscountEditor
                      draft={line.discountDraft}
                      error={line.discountError}
                      onChange={(draft) => onChangeDiscount(line.article.id, draft)}
                    />
                  </td>
                  <td>
                    {/* Flex inside the cell: a flex cell would lose its row height. */}
                    <div className="cart-quantity">
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => onChangeQuantity(line.article.id, line.quantity - 1)}
                      >
                        −
                      </Button>
                      <span>{line.quantity}</span>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => onChangeQuantity(line.article.id, line.quantity + 1)}
                      >
                        +
                      </Button>
                    </div>
                  </td>
                  <td>{formatChf(line.unitPriceCents * line.quantity)} CHF</td>
                  <td>
                    <Button type="button" variant="danger" size="sm" onClick={() => onRemove(line.article.id)}>
                      Entfernen
                    </Button>
                  </td>
                </tr>
                {noteShown && (
                  <tr className="cart-note-row">
                    <td colSpan={8}>
                      <div className="cart-note">
                        {/* Without presets there is nothing to pick; a text picked earlier stays shown. */}
                        {(notePresets.length > 0 || line.notePreset !== "") && (
                          <div className="cart-note-preset">
                            <Select
                              value={line.notePreset}
                              onValueChange={(value) => onChangeNote(line.article.id, { notePreset: value === NO_PRESET ? "" : value })}
                              placeholder="Text wählen"
                              aria-label={`Zusatztext zu ${line.article.name}`}
                              options={[
                                { value: NO_PRESET, label: "– kein Text –" },
                                // Deactivated or removed since: still the text of this sale.
                                ...(line.notePreset !== "" && !notePresets.includes(line.notePreset)
                                  ? [{ value: line.notePreset, label: line.notePreset }]
                                  : []),
                                ...notePresets.map((text) => ({ value: text, label: text })),
                              ]}
                            />
                          </div>
                        )}
                        <AutoGrowTextarea
                          id={`cart-note-${line.article.id}`}
                          value={line.note}
                          onChange={(e) => onChangeNote(line.article.id, { note: e.target.value })}
                          // Stays open when its text is deleted again.
                          onFocus={() => setNoteOpen(line.article.id, true)}
                          placeholder="Zusatzinfo, z.B. Name zum Bedrucken (wird auf allen Belegen gedruckt)"
                          aria-label={`Zusatzinfo zu ${line.article.name}`}
                          // To type right away after the pencil, but not when a tab with a note is shown.
                          autoFocus={line.note === "" && line.notePreset === ""}
                        />
                      </div>
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
        <tfoot>
          <tr>
            <td colSpan={6} className="cart-total-label">
              Zwischensumme
            </td>
            <td className="cart-total-value">{formatChf(subtotalCents)} CHF</td>
            <td></td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
