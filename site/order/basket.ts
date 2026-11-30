// Basket state for the /menu ordering page: lines, totals, saving to the phone, and the WhatsApp message.
import { ORDER, gbp } from "../menu";

export type Line = {
  key: string; // same item + same options = same line (quantity goes up)
  name: string;
  size?: "Medium" | "Large";
  details: string[]; // chosen options + extras, in plain words
  unit: number; // price of one, extras included
  qty: number;
};

export type Service = "Eat in" | "Takeaway";

const STORE = "melthouse-basket-v1";

export function loadBasket(): Line[] {
  try {
    const raw = localStorage.getItem(STORE);
    const v = raw ? JSON.parse(raw) : [];
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

export function saveBasket(lines: Line[]) {
  try {
    localStorage.setItem(STORE, JSON.stringify(lines));
  } catch {
    /* private mode: the basket still works for this visit */
  }
}

export const total = (lines: Line[]) => Math.round(lines.reduce((s, l) => s + l.unit * l.qty, 0) * 100) / 100;
export const count = (lines: Line[]) => lines.reduce((s, l) => s + l.qty, 0);

export function addLine(lines: Line[], line: Line): Line[] {
  const found = lines.find((l) => l.key === line.key);
  if (found) return lines.map((l) => (l.key === line.key ? { ...l, qty: l.qty + line.qty } : l));
  return [...lines, line];
}

export function setQty(lines: Line[], key: string, qty: number): Line[] {
  return qty <= 0 ? lines.filter((l) => l.key !== key) : lines.map((l) => (l.key === key ? { ...l, qty } : l));
}

/** Short code staff can call out, e.g. "MH-4821". */
export const orderCode = () => `MH-${Math.floor(1000 + Math.random() * 9000)}`;

export type Payment = "Cash" | "Card";

/** Guest text goes inside WhatsApp *bold*, so drop the characters WhatsApp reads as formatting. */
const plain = (s: string) => s.replace(/[*_~`]/g, "").replace(/\s+/g, " ").trim();

/**
 * The WhatsApp message, friendly style, written from the guest's side.
 * WhatsApp shows *text* as bold. `allergy` is null when the guest answered "No".
 */
export function orderText(
  lines: Line[],
  o: { code: string; name: string; service: Service; note: string; allergy: string | null; payment: Payment },
) {
  const rows = lines.map((l) => {
    const title = `🛍️ ${l.qty} × ${l.name}${l.size ? ` · ${l.size}` : ""} (${gbp(l.unit * l.qty)})`;
    return l.details.length ? `${title}\n      ↳ ${l.details.join(" · ")}` : title;
  });
  const note = plain(o.note);
  return [
    "Hi Melt House! 👋🍦",
    "I'd like to place an order 😊",
    "",
    `🧾 *Order #${o.code}*`,
    `👤 *${plain(o.name)}* · ${o.service === "Takeaway" ? "🥡 Takeaway" : "🍽️ Eat in"}`,
    "",
    ...rows,
    "",
    `💷 *Total: ${gbp(total(lines))}*`,
    o.allergy === null ? "✅ Allergy: No" : `⚠️ Allergy: *Yes* — ${plain(o.allergy)}`,
    ...(note ? [`📝 ${note}`] : []),
    o.payment === "Card" ? "💳 I'll pay by *card* at the counter" : "💵 I'll pay by *cash* at the counter",
    "",
    "Thank you! 💛",
  ]
    .filter((r, i, a) => !(r === "" && a[i - 1] === ""))
    .join("\n")
    .trim();
}

/** Direct WhatsApp link. The wa.me short link can turn emojis into "?" during its redirect; this one keeps them. */
export const whatsappLink = (text: string) => `https://api.whatsapp.com/send?phone=${ORDER.whatsapp}&text=${encodeURIComponent(text)}`;
