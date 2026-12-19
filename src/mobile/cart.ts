// The sale being put together on the phone, kept on the phone, so it
// survives closing the page or a pause until it is sent.

const CART_KEY = "tiny-sales-phone-cart";

export interface CartItem {
  articleId: number;
  quantity: number;
  /** Extra information for this article, printed on all documents; empty for none. */
  note: string;
  /** The text picked from the presets; empty for none. */
  notePreset: string;
}

export interface Cart {
  /** Optional name of the sale, e.g. the customer's. */
  label: string;
  items: CartItem[];
}

export const EMPTY_CART: Cart = { label: "", items: [] };

export function loadCart(): Cart {
  try {
    const stored = JSON.parse(localStorage.getItem(CART_KEY) ?? "null");
    if (stored && Array.isArray(stored.items)) {
      return {
        label: typeof stored.label === "string" ? stored.label : "",
        items: stored.items
          .filter(
            (item: CartItem) =>
              Number.isInteger(item.articleId) && Number.isInteger(item.quantity) && item.quantity > 0,
          )
          // Stored before notes existed: none.
          .map((item: CartItem) => ({
            ...item,
            note: typeof item.note === "string" ? item.note : "",
            notePreset: typeof item.notePreset === "string" ? item.notePreset : "",
          })),
      };
    }
  } catch {
    // Unreadable: start empty.
  }
  return EMPTY_CART;
}

export function saveCart(cart: Cart) {
  localStorage.setItem(CART_KEY, JSON.stringify(cart));
}

/** One more of the article; a new one goes on top, where it is seen. */
export function addToCart(cart: Cart, articleId: number): Cart {
  const existing = cart.items.find((item) => item.articleId === articleId);
  if (existing) {
    return {
      ...cart,
      items: cart.items.map((item) => (item.articleId === articleId ? { ...item, quantity: item.quantity + 1 } : item)),
    };
  }
  return { ...cart, items: [{ articleId, quantity: 1, note: "", notePreset: "" }, ...cart.items] };
}

export function setQuantity(cart: Cart, articleId: number, quantity: number): Cart {
  return {
    ...cart,
    items:
      quantity <= 0
        ? cart.items.filter((item) => item.articleId !== articleId)
        : cart.items.map((item) => (item.articleId === articleId ? { ...item, quantity } : item)),
  };
}

export function setNotePreset(cart: Cart, articleId: number, notePreset: string): Cart {
  return {
    ...cart,
    items: cart.items.map((item) => (item.articleId === articleId ? { ...item, notePreset } : item)),
  };
}

export function setNote(cart: Cart, articleId: number, note: string): Cart {
  return {
    ...cart,
    items: cart.items.map((item) => (item.articleId === articleId ? { ...item, note } : item)),
  };
}
