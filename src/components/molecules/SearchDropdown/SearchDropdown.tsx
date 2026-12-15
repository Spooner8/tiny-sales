import { Children, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";

import { Input } from "../../atoms/Input";

/** Rows shown at once; the list scrolls for more. */
const VISIBLE_RESULTS = 8;
/** Hundreds of rows would slow down typing and nobody scrolls through them. */
const MAX_RESULTS = 100;

export interface SearchDropdownProps {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  /** The results as `li.article-picker-result`. */
  children: ReactNode;
}

/**
 * A search field whose results open over the content below instead of
 * pushing it down. Escape or a click elsewhere closes them, the search stays.
 */
export function SearchDropdown({ value, onChange, placeholder, children }: SearchDropdownProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const [open, setOpen] = useState(false);
  const results = Children.toArray(children);
  const shown = results.slice(0, MAX_RESULTS);
  const visible = open && results.length > 0;

  // Rows differ in height (stock, long names), so the list is cut off where
  // the first row too many begins.
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const next = list.children[VISIBLE_RESULTS] as HTMLElement | undefined;
    list.style.maxHeight = next ? `${next.offsetTop}px` : "";
  });

  // Another search starts at its first result.
  useLayoutEffect(() => {
    if (listRef.current) listRef.current.scrollTop = 0;
  }, [value]);

  useEffect(() => {
    if (!visible) return;
    function closeOutside(event: PointerEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, [visible]);

  return (
    <div
      ref={rootRef}
      className="search-dropdown"
      onKeyDown={(e) => {
        if (e.key !== "Escape" || !visible) return;
        // Closes the results only, not the window they are in.
        e.stopPropagation();
        setOpen(false);
      }}
      onBlur={(e) => {
        if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setOpen(false);
      }}
    >
      <Input
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        placeholder={placeholder}
      />
      {visible && (
        <ul ref={listRef} className="article-picker-results search-dropdown-results">
          {shown}
          {results.length > shown.length && (
            <li className="search-dropdown-more muted">
              {results.length - shown.length} weitere Treffer – bitte genauer suchen.
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
