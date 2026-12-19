import { Pencil } from "lucide-react";
import { Fragment, useState } from "react";

import { Button } from "../../atoms/Button";
import { Select } from "../../atoms/Select";
import { AutoGrowTextarea } from "../../molecules/AutoGrowTextarea";
import { LineDiscountEditor } from "../../molecules/LineDiscountEditor";
import { LinePriceInput } from "../../molecules/LinePriceInput";
import { PriceTag } from "../../molecules/PriceTag";
import { combineNote } from "../../../lib/itemNote";
import { formatChf } from "../../../lib/money/change";
import type { LineDiscountDraft } from "../../../lib/money/discount";
import type { LineDiscount } from "../../../types/sale";

/** Stands for "no text" in the dropdown, whose empty value means nothing selected. */
const NO_PRESET = "__none__";

/** An order line as edited in the order. */
export interface OrderLine {
  /** Identifies the line while editing; an article can be on several lines. */
  key: string;
  /** Set for lines saved before; they keep their prices. */
  id: number | null;
  articleId: number;
  articleCode: string;
  articleName: string;
  articleInternalNumber: string | null;
  quantity: number;
  /** Regular unit price when the line was added. */
  listPriceCents: number;
  /** Unit price after the article promotion when the line was added. */
  salePriceCents: number;
  articleDiscountPercent: number;
  discountDraft: LineDiscountDraft;
  /** The validated line discount (null if none or invalid). */
  discount: LineDiscount | null;
  discountError: string | null;
  /** salePriceCents after the line discount. */
  unitPriceCents: number;
  note: string;
  /** The text picked from the presets; empty for none. Together with `note` the extra information. */
  notePreset: string;
  /** For a new line of a base article the values picked; saved lines keep theirs. */
  optionValueIds: number[];
}

export interface OrderItemsTableProps {
  lines: OrderLine[];
  /** Without handlers the lines are shown read-only, e.g. for completed orders. */
  onChangeQuantity?: (key: string, quantity: number) => void;
  onChangeDiscount?: (key: string, draft: LineDiscountDraft) => void;
  onChangeNote?: (key: string, change: { note?: string; notePreset?: string }) => void;
  /** The texts to pick from before the typed note (Zusatztexte); none: no dropdown. */
  notePresets?: string[];
  onRemove?: (key: string) => void;
  /**
   * Current stock per article id, shown with each line for information:
   * orders don't reserve or deduct stock before they are completed.
   */
  stockByArticle?: Map<number, number>;
}

export function OrderItemsTable({
  lines,
  onChangeQuantity,
  onChangeDiscount,
  onChangeNote,
  notePresets = [],
  onRemove,
  stockByArticle,
}: OrderItemsTableProps) {
  const editable = onChangeQuantity !== undefined;
  // Lines whose note field was opened with the pencil; a note that has been
  // entered always shows.
  const [openNotes, setOpenNotes] = useState<ReadonlySet<string>>(new Set());

  function setNoteOpen(key: string, open: boolean) {
    setOpenNotes((prev) => {
      const next = new Set(prev);
      if (open) next.add(key);
      else next.delete(key);
      return next;
    });
  }

  const subtotalCents = lines.reduce((sum, line) => sum + line.unitPriceCents * line.quantity, 0);

  if (lines.length === 0) {
    return <p className="muted">Noch keine Artikel im Auftrag.</p>;
  }

  return (
    <div className="table-scroll">
      <table className="data-table cart-table order-items-table">
        <thead>
          <tr>
            <th>Art-Nr.</th>
            <th className="col-name">Artikel</th>
            {!onChangeNote && <th className="order-items-note">Zusatzinfo</th>}
            <th>Einzelpreis</th>
            {(editable || lines.some((line) => line.discount)) && <th>Rabatt</th>}
            <th>Menge</th>
            <th>Summe</th>
            {editable && <th></th>}
          </tr>
        </thead>
        <tbody>
          {lines.map((line) => {
            const noteShown = line.note !== "" || line.notePreset !== "" || openNotes.has(line.key);
            return (
            <Fragment key={line.key}>
            <tr className={onChangeNote && noteShown ? "cart-row-with-note" : undefined}>
              <td>{line.articleCode}</td>
              <td className="col-name">
                {line.articleName}
                {line.articleInternalNumber && <span className="muted"> ({line.articleInternalNumber})</span>}
                {onChangeNote && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="cart-note-button"
                    title="Zusatzinfo zum Artikel"
                    aria-label={`Zusatzinfo zu ${line.articleName}`}
                    aria-expanded={noteShown}
                    onClick={() => {
                      // A field with a note stays open: clear it to get rid of the note.
                      if (line.note !== "" || line.notePreset !== "") {
                        document.getElementById(`order-note-${line.key}`)?.focus();
                      } else setNoteOpen(line.key, !noteShown);
                    }}
                  >
                    <Pencil size={14} />
                  </Button>
                )}
                {stockByArticle?.has(line.articleId) && (
                  <span className="cart-stock-hint">Bestand: {stockByArticle.get(line.articleId)}</span>
                )}
              </td>
              {!onChangeNote && <td className="order-items-note">{combineNote(line.notePreset, line.note) || "–"}</td>}
              <td>
                {onChangeDiscount ? (
                  <LinePriceInput
                    listPriceCents={line.listPriceCents}
                    unitPriceCents={line.unitPriceCents}
                    articleDiscountPercent={line.articleDiscountPercent}
                    draft={line.discountDraft}
                    error={line.discountError}
                    onChange={(draft) => onChangeDiscount(line.key, draft)}
                  />
                ) : (
                  <PriceTag
                    listPriceCents={line.listPriceCents}
                    salePriceCents={line.unitPriceCents}
                    discountPercent={line.discount ? undefined : line.articleDiscountPercent}
                  />
                )}
              </td>
              {editable ? (
                <td>
                  <LineDiscountEditor
                    draft={line.discountDraft}
                    error={line.discountError}
                    onChange={(draft) => onChangeDiscount?.(line.key, draft)}
                  />
                </td>
              ) : (
                lines.some((l) => l.discount) && <td>{line.discountDraft.kind === "none" ? "–" : discountLabel(line)}</td>
              )}
              <td>
                {/* Flex inside the cell: a flex cell would lose its row height. */}
                <div className="cart-quantity">
                  {editable && (
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => onChangeQuantity(line.key, line.quantity - 1)}
                    >
                      −
                    </Button>
                  )}
                  <span>{line.quantity}</span>
                  {editable && (
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => onChangeQuantity(line.key, line.quantity + 1)}
                    >
                      +
                    </Button>
                  )}
                </div>
              </td>
              <td>{formatChf(line.unitPriceCents * line.quantity)} CHF</td>
              {editable && (
                <td>
                  <Button type="button" variant="danger" size="sm" onClick={() => onRemove?.(line.key)}>
                    Entfernen
                  </Button>
                </td>
              )}
            </tr>
            {onChangeNote && noteShown && (
              <tr className="cart-note-row">
                <td colSpan={7}>
                  <div className="cart-note">
                    {/* Without presets there is nothing to pick; a text picked earlier stays shown. */}
                    {(notePresets.length > 0 || line.notePreset !== "") && (
                      <div className="cart-note-preset">
                        <Select
                          value={line.notePreset}
                          onValueChange={(value) => onChangeNote(line.key, { notePreset: value === NO_PRESET ? "" : value })}
                          placeholder="Text wählen"
                          aria-label={`Zusatztext zu ${line.articleName}`}
                          options={[
                            { value: NO_PRESET, label: "– kein Text –" },
                            // Deactivated or removed since: still the text of this line.
                            ...(line.notePreset !== "" && !notePresets.includes(line.notePreset)
                              ? [{ value: line.notePreset, label: line.notePreset }]
                              : []),
                            ...notePresets.map((text) => ({ value: text, label: text })),
                          ]}
                        />
                      </div>
                    )}
                    <AutoGrowTextarea
                      id={`order-note-${line.key}`}
                      value={line.note}
                      onChange={(e) => onChangeNote(line.key, { note: e.target.value })}
                      // Stays open when its text is deleted again.
                      onFocus={() => setNoteOpen(line.key, true)}
                      placeholder="Zusatzinfo, z.B. Name zum Bedrucken (wird auf allen Belegen gedruckt)"
                      aria-label={`Zusatzinfo zu ${line.articleName}`}
                      // To type right away after the pencil, but not when a line with a note is shown.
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
            <td colSpan={(editable || lines.some((line) => line.discount) ? 6 : 5) - (onChangeNote ? 1 : 0)} className="cart-total-label">
              Zwischensumme
            </td>
            <td className="cart-total-value">{formatChf(subtotalCents)} CHF</td>
            {editable && <td></td>}
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

function discountLabel(line: OrderLine): string {
  if (line.discountDraft.kind === "price") return "Preis angepasst";
  return line.discountDraft.kind === "percent" ? `−${line.discountDraft.input} %` : `−${line.discountDraft.input} CHF`;
}
