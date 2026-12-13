import { useEffect, useState } from "react";

import { Input } from "../../atoms/Input";

export interface MillimetreInputProps {
  id: string;
  /** In millimetres, to a tenth. */
  value: number;
  onChange: (value: number) => void;
}

/** "38.5" or "38,5" as 38.5; null while what is typed is no number yet. */
export function parseMillimetres(text: string): number | null {
  const normalized = text.trim().replace(",", ".");
  if (!/^\d+(\.\d*)?$/.test(normalized)) return null;
  return Math.round(Number(normalized) * 10) / 10;
}

/** 38.5 as "38.5", 40 as "40". */
function formatMillimetres(value: number): string {
  return String(Math.round(value * 10) / 10);
}

/**
 * A length in millimetres to a tenth, e.g. 38.5. Keeps the text as typed
 * (a number input would turn "38." into 38 and swallow the point), and takes
 * a comma as well as a point.
 */
export function MillimetreInput({ id, value, onChange }: MillimetreInputProps) {
  const [text, setText] = useState(() => formatMillimetres(value));

  // A value set from outside, e.g. a template picked: show it.
  useEffect(() => {
    if (parseMillimetres(text) !== value) setText(formatMillimetres(value));
  }, [value]);

  return (
    <Input
      id={id}
      type="text"
      inputMode="decimal"
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        const parsed = parseMillimetres(e.target.value);
        if (parsed !== null) onChange(parsed);
      }}
      onBlur={() => setText(formatMillimetres(value))}
    />
  );
}
