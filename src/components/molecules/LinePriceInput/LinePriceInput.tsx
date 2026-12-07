import { Badge } from "../../atoms/Badge";
import { Button } from "../../atoms/Button";
import { Input } from "../../atoms/Input";
import { formatChf } from "../../../lib/money/change";
import { centsToChfString } from "../../../lib/money/chfInput";
import { EMPTY_LINE_DISCOUNT, formatPercent } from "../../../lib/money/discount";
import type { LineDiscountDraft } from "../../../lib/money/discount";

export interface LinePriceInputProps {
  /** Regular price before the promotion, shown when the price differs. */
  listPriceCents: number;
  /** Unit price charged, after the promotion and the line discount. */
  unitPriceCents: number;
  /** The article's promotion, shown as long as no line discount replaces it. */
  articleDiscountPercent: number;
  draft: LineDiscountDraft;
  error?: string | null;
  onChange: (draft: LineDiscountDraft) => void;
}

/**
 * The unit price of a line, to be typed over: what is typed replaces the
 * article's price and any line discount ("price"); ↺ goes back to the
 * article's price.
 */
export function LinePriceInput({
  listPriceCents,
  unitPriceCents,
  articleDiscountPercent,
  draft,
  error,
  onChange,
}: LinePriceInputProps) {
  const overridden = draft.kind === "price";
  return (
    <div className="line-price">
      <div className="line-price-row">
        <Input
          type="text"
          inputMode="decimal"
          value={overridden ? draft.input : centsToChfString(unitPriceCents)}
          onChange={(e) => onChange({ kind: "price", input: e.target.value })}
          onFocus={(e) => e.target.select()}
          aria-label="Einzelpreis in CHF"
          className="line-price-input"
        />
        {overridden && (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => onChange(EMPTY_LINE_DISCOUNT)}
            aria-label="Artikelpreis wiederherstellen"
            title="Artikelpreis wiederherstellen"
          >
            ↺
          </Button>
        )}
      </div>
      {unitPriceCents !== listPriceCents && (
        <span className="muted">
          statt {formatChf(listPriceCents)}
          {draft.kind === "none" && articleDiscountPercent > 0 && (
            <>
              {" "}
              <Badge tone="primary">−{formatPercent(articleDiscountPercent)}</Badge>
            </>
          )}
        </span>
      )}
      {overridden && error && <span className="field-error">{error}</span>}
    </div>
  );
}
