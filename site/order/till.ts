// Sends the guest's order straight to the Melt House till (the POS app at
// pos.melthouse.co.uk): it lands in the till's Online tab with a chime, prints
// in the kitchen and shows on the Kitchen Display. The till re-checks every
// price, opening hours and busy mode, so its total is the one that counts.
// Dishes are matched to the till's menu by name; a choice that can't be
// matched goes to the kitchen as a note on the dish. If a dish or a required
// choice can't be matched, or the till can't be reached, the basket falls back
// to WhatsApp as before.
import type { Line, Payment, Service } from "./basket";

export const TILL = "https://pos.melthouse.co.uk";

type TillOption = { id: number; name: string; price_delta: number };
type TillGroup = { id: number; name: string; selection_type: "single" | "multiple"; min_select: number; max_select: number | null; required: boolean; options: TillOption[] };
type TillItem = { id: number; name: string; online_available?: number; sold_out_until?: string | null; modifierGroups?: TillGroup[] };

export type TillLine = { menu_item_id: number; quantity: number; notes?: string; selected_options: number[] };

/** Lower case, no accents ("Crêpe" = "crepe"), single spaces, "&" = "and". */
const norm = (s: string) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/&/g, "and").replace(/\s+/g, " ").trim();

export async function tillMenu(signal?: AbortSignal): Promise<TillItem[]> {
  const res = await fetch(`${TILL}/api/menu`, { signal, cache: "no-store" });
  if (!res.ok) throw new Error("menu");
  const data = await res.json();
  return (data.items ?? []) as TillItem[];
}

/** One basket line as the till wants it, or the reason it can't be matched. */
export function matchLine(line: Line, menu: TillItem[]): TillLine | { problem: string } {
  const names = [line.name, line.name.replace(/^gelato:\s*/i, "")].map(norm);
  const item = menu.find((i) => names.includes(norm(i.name)));
  if (!item) return { problem: line.name };

  // Words the guest chose: the size, each choice, each extra ("+ Turmeric", "+ Extra sauce: Caramel").
  const words: string[] = [];
  if (line.size) words.push(line.size === "Medium" ? "Med" : line.size, line.size);
  for (const d of line.details) {
    for (const part of d.replace(/^\+\s*/, "").split(/,\s*|:\s*/)) if (part.trim()) words.push(part.trim());
  }
  const wanted = new Set(words.map(norm));
  const used = new Set<string>();
  const picked: number[] = [];

  for (const g of item.modifierGroups ?? []) {
    const hits = g.options.filter((o) => wanted.has(norm(o.name)));
    const limit = g.selection_type === "single" ? 1 : g.max_select ?? hits.length;
    const take = hits.slice(0, limit);
    take.forEach((o) => { picked.push(o.id); used.add(norm(o.name)); });
    const needed = g.required || g.min_select > 0;
    if (needed && take.length < Math.max(1, g.min_select)) {
      // A required choice the website shows as a default (e.g. Single shot, Med): its free option.
      const free = g.options.find((o) => Number(o.price_delta) === 0 && !take.includes(o));
      if (free && take.length + 1 >= Math.max(1, g.min_select)) picked.push(free.id);
      else return { problem: `${line.name} (${g.name})` };
    }
  }
  const leftover = line.details.filter((d) => !d.replace(/^\+\s*/, "").split(/,\s*|:\s*/).every((p) => used.has(norm(p.trim()))));
  return { menu_item_id: item.id, quantity: line.qty, selected_options: picked, ...(leftover.length ? { notes: leftover.join(" · ") } : {}) };
}

export type TillOrder = {
  lines: Line[];
  service: Service;
  name: string;
  phone: string;
  email: string;
  allergy: string | null;
  note: string;
  payment: Payment;
  /** ISO time, or null for as soon as possible. */
  when: string | null;
};

export type TillResult =
  | { ok: true; orderNumber: string; total: number }
  | { ok: false; reason: string; fallback: boolean };

export async function sendToTill(o: TillOrder): Promise<TillResult> {
  let menu: TillItem[];
  try {
    menu = await tillMenu();
  } catch {
    return { ok: false, reason: "We couldn't reach the café's till.", fallback: true };
  }
  const items: TillLine[] = [];
  for (const l of o.lines) {
    const m = matchLine(l, menu);
    if ("problem" in m) return { ok: false, reason: `${m.problem} can't be ordered online right now.`, fallback: true };
    items.push(m);
  }
  try {
    const res = await fetch(`${TILL}/api/public/orders`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        order_type: o.service === "Eat in" ? "dine_in" : "takeaway",
        customer_name: o.name.trim(),
        customer_phone: o.phone.replace(/[\s-]/g, ""),
        customer_email: o.email.trim() || undefined,
        allergy: o.allergy ? { has: true, allergens: [], notes: o.allergy } : { has: false },
        notes: [o.note.trim(), `Paying by ${o.payment.toLowerCase()} at the counter`].filter(Boolean).join("\n"),
        scheduled_for: o.when,
        pay_online: false,
        items,
      }),
    });
    const data = await res.json().catch(() => ({}));
    // The till said no (closed, busy, a dish sold out…): say why, and WhatsApp stays possible.
    if (!res.ok) return { ok: false, reason: data.error || "The café's till couldn't take the order.", fallback: true };
    return { ok: true, orderNumber: data.order_number, total: Number(data.total) };
  } catch {
    return { ok: false, reason: "We couldn't reach the café's till.", fallback: true };
  }
}

/** "As soon as possible" plus every 15 minutes from 20 minutes from now until closing (UK time). */
export function collectionTimes(openHour: number, closeHour: number, now = new Date()): { label: string; iso: string }[] {
  const out: { label: string; iso: string }[] = [];
  const t = new Date(now.getTime() + 20 * 60000);
  t.setSeconds(0, 0);
  t.setMinutes(Math.ceil(t.getMinutes() / 15) * 15);
  const ukHour = (d: Date) => Number(new Intl.DateTimeFormat("en-GB", { hour: "numeric", hourCycle: "h23", timeZone: "Europe/London" }).format(d));
  for (let i = 0; i < 64 && out.length < 40; i++, t.setMinutes(t.getMinutes() + 15)) {
    const h = ukHour(t);
    if (h < openHour || h >= Math.min(closeHour, 24)) continue;
    out.push({ iso: t.toISOString(), label: new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" }).format(t) });
  }
  return out;
}
