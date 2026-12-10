// Sends the guest's order straight to the Melt House till (the POS app at
// pos.melthouse.co.uk): it lands in the till's Online tab with a chime, prints
// in the kitchen and shows on the Kitchen Display. The till re-checks every
// price, opening hours and busy mode, so its total is the one that counts.
// Dishes are matched to the till's menu by name; a choice that can't be
// matched goes to the kitchen as a note on the dish. If a dish or a required
// choice can't be matched, or the till can't be reached, the guest is asked to
// order at the counter.
import type { Line, Service } from "./basket";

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

/** Dishes the till calls something else (website name → till name). */
const TILL_NAMES: Record<string, string> = {
  abc: "abc juice",
  cookies: "cookie",
  "strawberry and white chocolate": "strawberry and white chocolate pancakes",
};

/** One basket line as the till wants it, or the reason it can't be matched. */
export function matchLine(line: Line, menu: TillItem[]): TillLine | { problem: string } {
  const name = norm(line.name.replace(/^gelato:\s*/i, ""));
  const item = menu.find((i) => norm(i.name) === (TILL_NAMES[name] ?? name));
  if (!item) return { problem: line.name };
  const groups = item.modifierGroups ?? [];
  const isOption = (w: string) => groups.some((g) => g.options.some((o) => norm(o.name) === norm(w)));

  // What the guest chose. `label` is the kind of extra ("+ Extra sauce: Strawberry"), which must
  // only match a till group of that kind, never e.g. the strawberry scoop.
  const chosen = line.details.map((detail) => {
    const text = detail.replace(/^\+\s*/, "").trim();
    const extra = detail.startsWith("+") ? text.match(/^([^:]+):\s*(.+)$/) : null;
    if (extra) return { detail, paid: true, label: norm(extra[1]), words: [extra[2]] };
    // "Tomato, Avocado & Mozzarella" is one option; "Mango, 2× Pistachio" is several.
    const words = isOption(text) ? [text] : text.split(/,\s*/).map((w) => w.replace(/^\d+×\s*/, ""));
    return { detail, paid: detail.startsWith("+"), label: "", words };
  });
  const used = new Set<string>();
  const picked: number[] = [];

  for (const g of groups) {
    // A choice fills a required group, a paid extra an optional one: a strawberry scoop is never charged as strawberry sauce.
    const optional = !g.required && g.min_select === 0;
    const wanted = new Set(chosen.filter((c) => c.paid === optional).filter((c) => !c.label || norm(g.name).includes(c.label)).flatMap((c) => c.words.map(norm)));
    if (line.size) wanted.add(line.size === "Medium" ? "med" : "large").add(norm(line.size));
    const hits = g.options.filter((o) => wanted.has(norm(o.name)));
    const limit = g.selection_type === "single" ? 1 : g.max_select ?? hits.length;
    const take = hits.slice(0, limit);
    take.forEach((o) => { picked.push(o.id); used.add(norm(o.name)); });
    const min = Math.max(g.required ? 1 : 0, g.min_select);
    if (take.length < min) {
      // Only size and shot have a safe default (Med, Single shot); never guess a dish or flavour.
      const free = /^(size|shot)/i.test(g.name) ? g.options.find((o) => Number(o.price_delta) === 0) : undefined;
      if (!free) return { problem: `${line.name} (${g.name})` };
      picked.push(free.id);
    }
  }
  // Unmatched choices, and scoops of the same flavour ("2× Mango"), go to the kitchen as a note.
  const leftover = chosen.filter((c) => /\d×/.test(c.detail) || !c.words.every((w) => used.has(norm(w)))).map((c) => c.detail);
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
  /** ISO time, or null for as soon as possible. */
  when: string | null;
};

export type TillResult =
  | { ok: true; orderNumber: string; total: number }
  | { ok: false; reason: string };

export async function sendToTill(o: TillOrder): Promise<TillResult> {
  let menu: TillItem[];
  try {
    menu = await tillMenu();
  } catch {
    return { ok: false, reason: "We couldn't reach the café. Please try again, or order at the counter." };
  }
  const items: TillLine[] = [];
  for (const l of o.lines) {
    const m = matchLine(l, menu);
    if ("problem" in m) return { ok: false, reason: `${m.problem} can't be ordered online right now. Please remove it, or order it at the counter.` };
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
        notes: [o.note.trim(), "Pay at collection"].filter(Boolean).join("\n"),
        scheduled_for: o.when,
        pay_online: false,
        items,
      }),
    });
    const data = await res.json().catch(() => ({}));
    // The till said no (closed, busy, a dish sold out…): say why.
    if (!res.ok) return { ok: false, reason: data.error || "Sorry, the order didn't go through. Please order at the counter." };
    return { ok: true, orderNumber: data.order_number, total: Number(data.total) };
  } catch {
    // The order may have arrived even though the answer got lost: don't invite a second one.
    return { ok: false, reason: "The connection dropped. Please check at the counter before sending again." };
  }
}

/** Is the café open right now, UK time? */
export const isOpenNow = (openHour: number, closeHour: number, now = new Date()) => {
  const h = Number(new Intl.DateTimeFormat("en-GB", { hour: "numeric", hourCycle: "h23", timeZone: "Europe/London" }).format(now));
  return h >= openHour && h < closeHour;
};

/** Every 15 minutes the café is open, from 25 minutes from now (the till needs 20), marked "Tomorrow" where it is (UK time). */
export function collectionTimes(openHour: number, closeHour: number, now = new Date()): { label: string; iso: string }[] {
  const out: { label: string; iso: string }[] = [];
  const t = new Date(now.getTime() + 25 * 60000);
  t.setSeconds(0, 0);
  t.setMinutes(Math.ceil(t.getMinutes() / 15) * 15);
  const ukHour = (d: Date) => Number(new Intl.DateTimeFormat("en-GB", { hour: "numeric", hourCycle: "h23", timeZone: "Europe/London" }).format(d));
  const ukDay = (d: Date) => new Intl.DateTimeFormat("en-GB", { dateStyle: "short", timeZone: "Europe/London" }).format(d);
  for (let i = 0; i < 96; i++, t.setMinutes(t.getMinutes() + 15)) {
    const h = ukHour(t);
    if (h < openHour || h >= Math.min(closeHour, 24)) continue;
    out.push({ iso: t.toISOString(), label: (ukDay(t) === ukDay(now) ? "" : "Tomorrow ") + new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" }).format(t) });
  }
  return out;
}
