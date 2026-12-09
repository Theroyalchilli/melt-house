"use client";

import { useEffect, useRef, useState } from "react";
import { ORDER, gbp } from "../menu";
import { orderCode, orderText, setQty, total, whatsappLink, type Line, type Payment, type Service } from "./basket";
import { collectionTimes, sendToTill } from "./till";

const DETAILS = "melthouse-details-v1";

/** `viaTill`: the order is on the café's till; otherwise it went by WhatsApp. */
export type Sent = { code: string; text: string; link: string; name: string; viaTill: boolean; when: string | null };

type Props = { lines: Line[]; onLines: (l: Line[]) => void; onSent: (s: Sent) => void };

/** The basket: change quantities, eat in or takeaway, name and mobile, a time, a note, then send the order to the café's till (WhatsApp if the till can't take it). */
export default function BasketSheet({ lines, onLines, onSent }: Props) {
  const [service, setService] = useState<Service>("Eat in");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [when, setWhen] = useState<string>("");
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<{ reason: string; fallback: boolean } | null>(null);
  const [note, setNote] = useState("");
  const [hasAllergy, setHasAllergy] = useState<boolean | null>(null);
  const [allergy, setAllergy] = useState("");
  const [payment, setPayment] = useState<Payment | null>(null);
  const [tried, setTried] = useState(false);

  // Keep what the guest typed for this visit, so closing and reopening the sheet never loses it.
  const loaded = useRef(false);
  useEffect(() => {
    try {
      const d = JSON.parse(sessionStorage.getItem(DETAILS) || "null");
      if (d) {
        if (d.service === "Eat in" || d.service === "Takeaway") setService(d.service);
        if (typeof d.name === "string") setName(d.name);
        if (typeof d.phone === "string") setPhone(d.phone);
        if (typeof d.email === "string") setEmail(d.email);
        if (typeof d.note === "string") setNote(d.note);
        if (typeof d.hasAllergy === "boolean") setHasAllergy(d.hasAllergy);
        if (typeof d.allergy === "string") setAllergy(d.allergy);
        if (d.payment === "Cash" || d.payment === "Card") setPayment(d.payment);
      }
    } catch {
      /* nothing saved, or private mode */
    }
    loaded.current = true;
  }, []);
  useEffect(() => {
    if (!loaded.current) return;
    try {
      sessionStorage.setItem(DETAILS, JSON.stringify({ service, name, phone, email, note, hasAllergy, allergy, payment }));
    } catch {
      /* private mode: the form still works */
    }
  }, [service, name, phone, email, note, hasAllergy, allergy, payment]);

  const nameRef = useRef<HTMLInputElement>(null);
  const phoneRef = useRef<HTMLInputElement>(null);
  const times = collectionTimes(ORDER.openHour, ORDER.closeHour);
  const allergyRef = useRef<HTMLFieldSetElement>(null);
  const payRef = useRef<HTMLFieldSetElement>(null);
  const empty = lines.length === 0;
  const nameOk = name.trim().length > 0;
  const phoneOk = /^07\d{9}$/.test(phone.replace(/[\s-]/g, ""));
  const emailOk = !email.trim() || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
  const allergyOk = hasAllergy === false || (hasAllergy === true && allergy.trim().length > 0);
  const payOk = payment !== null;

  const whatsapp = (code = orderCode()) => {
    const text = orderText(lines, { code, name: name.trim(), service, note, allergy: hasAllergy ? allergy.trim() : null, payment: payment! });
    return { code, text, link: whatsappLink(text) };
  };

  const send = async () => {
    setTried(true);
    setProblem(null);
    if (!nameOk) nameRef.current?.focus();
    else if (!phoneOk) phoneRef.current?.focus();
    else if (!allergyOk) allergyRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    else if (!payOk) payRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    if (empty || !nameOk || !phoneOk || !emailOk || !allergyOk || !payment || sending) return;
    setSending(true);
    const r = await sendToTill({ lines, service, name, phone, email, allergy: hasAllergy ? allergy.trim() : null, note, payment, when: when || null });
    setSending(false);
    if (r.ok) {
      const w = whatsapp(r.orderNumber);
      onSent({ ...w, name: name.trim(), viaTill: true, when: when || null });
    } else {
      setProblem({ reason: r.reason, fallback: r.fallback });
    }
  };

  const sendWhatsapp = () => {
    const w = whatsapp();
    onSent({ ...w, name: name.trim(), viaTill: false, when: null });
    window.location.href = w.link;
  };

  return (
    <div className="flex max-h-[inherit] flex-col">
      <div className="overflow-y-auto px-5 pt-6 pb-4 md:px-7">
        <h2 className="text-[22px] font-semibold">Your order</h2>

        {empty ? (
          <p className="mh-italic mt-4 text-[18px]">Nothing here yet. Tap + next to anything on the menu.</p>
        ) : (
          <ul className="mt-4 divide-y divide-line">
            {lines.map((l) => (
              <li key={l.key} className="flex items-start gap-3 py-3">
                <div className="min-w-0 flex-1">
                  <p className="font-medium leading-snug">
                    {l.name}
                    {l.size && <span className="text-muted"> · {l.size}</span>}
                  </p>
                  {l.details.length > 0 && <p className="mt-0.5 text-[13px] leading-snug text-muted">{l.details.join(" · ")}</p>}
                  <p className="tnum mt-1 text-[14px] font-semibold">{gbp(l.unit * l.qty)}</p>
                </div>
                <div className="mh-qty shrink-0">
                  <button type="button" aria-label={`One less ${l.name}`} className="mh-step" onClick={() => onLines(setQty(lines, l.key, l.qty - 1))}>
                    −
                  </button>
                  <span className="tnum w-5 text-center">{l.qty}</span>
                  <button type="button" aria-label={`One more ${l.name}`} className="mh-step" onClick={() => onLines(setQty(lines, l.key, l.qty + 1))}>
                    +
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}

        {!empty && (
          <>
            <fieldset className="mt-5">
              <legend className="mh-kicker mb-2">How are you enjoying it?</legend>
              <div className="grid grid-cols-2 gap-2">
                {(["Eat in", "Takeaway"] as const).map((s) => (
                  <button key={s} type="button" aria-pressed={service === s} onClick={() => setService(s)} className="mh-chip justify-center">
                    {s}
                  </button>
                ))}
              </div>
            </fieldset>

            <label className="mt-5 block">
              <span className="mh-kicker">Your name</span>
              <input
                ref={nameRef}
                value={name}
                onChange={(e) => setName(e.target.value)}
                autoComplete="given-name"
                maxLength={40}
                placeholder="So we can call you"
                className="mh-input mt-2"
                aria-invalid={tried && !nameOk}
              />
              {tried && !nameOk && <span className="mt-1 block text-[13px] font-medium text-[#a3361f]">Please add your name.</span>}
            </label>

            <label className="mt-5 block">
              <span className="mh-kicker">Your mobile</span>
              <input
                ref={phoneRef}
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                autoComplete="tel"
                inputMode="tel"
                maxLength={16}
                placeholder="07…"
                className="mh-input mt-2"
                aria-invalid={tried && !phoneOk}
              />
              {tried && !phoneOk && <span className="mt-1 block text-[13px] font-medium text-[#a3361f]">Please add a UK mobile number (starts 07).</span>}
            </label>

            <label className="mt-5 block">
              <span className="mh-kicker">Email (optional)</span>
              <input
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete="email"
                inputMode="email"
                type="email"
                maxLength={120}
                placeholder="For your order confirmation"
                className="mh-input mt-2"
                aria-invalid={tried && !emailOk}
              />
              {tried && !emailOk && <span className="mt-1 block text-[13px] font-medium text-[#a3361f]">Please check your email address.</span>}
            </label>

            <label className="mt-5 block">
              <span className="mh-kicker">When?</span>
              <select value={when} onChange={(e) => setWhen(e.target.value)} className="mh-input mt-2">
                <option value="">As soon as possible</option>
                {times.map((t) => (
                  <option key={t.iso} value={t.iso}>{t.label}</option>
                ))}
              </select>
            </label>

            <fieldset ref={allergyRef} className="mt-5">
              <legend className="mh-kicker mb-2">Any food allergies?</legend>
              <div className="grid grid-cols-2 gap-2">
                {([false, true] as const).map((v) => (
                  <button key={String(v)} type="button" aria-pressed={hasAllergy === v} onClick={() => setHasAllergy(v)} className="mh-chip justify-center">
                    {v ? "Yes" : "No"}
                  </button>
                ))}
              </div>
              {hasAllergy && (
                <input
                  value={allergy}
                  onChange={(e) => setAllergy(e.target.value)}
                  maxLength={120}
                  placeholder="Which allergy? e.g. nuts, dairy"
                  className="mh-input mt-2"
                  aria-label="Which allergy?"
                  aria-invalid={tried && !allergyOk}
                  autoFocus
                />
              )}
              {tried && !allergyOk && (
                <span className="mt-1 block text-[13px] font-medium text-[#a3361f]">{hasAllergy ? "Please tell us which allergy." : "Please choose Yes or No."}</span>
              )}
            </fieldset>

            <fieldset ref={payRef} className="mt-5">
              <legend className="mh-kicker mb-2">Paying at the counter by</legend>
              <div className="grid grid-cols-2 gap-2">
                {(["Cash", "Card"] as const).map((p) => (
                  <button key={p} type="button" aria-pressed={payment === p} onClick={() => setPayment(p)} className="mh-chip justify-center">
                    {p === "Cash" ? "💵 Cash" : "💳 Card"}
                  </button>
                ))}
              </div>
              {tried && !payOk && <span className="mt-1 block text-[13px] font-medium text-[#a3361f]">Please choose cash or card.</span>}
            </fieldset>

            <label className="mt-5 block">
              <span className="mh-kicker">Requests (optional)</span>
              <textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={240} rows={2} placeholder="e.g. extra hot, no ice" className="mh-input mt-2 resize-none" />
            </label>

            <p className="mh-allergy mt-4">{ORDER.allergyNote}</p>
          </>
        )}
      </div>

      {!empty && (
        <div className="mh-sheet-foot is-stack">
          <div className="flex items-baseline justify-between">
            <span className="text-muted">Total · pay at the counter</span>
            <span className="tnum text-[22px] font-semibold">{gbp(total(lines))}</span>
          </div>
          {problem && (
            <p role="alert" className="text-[14px] font-medium text-[#a3361f]">
              {problem.reason}
              {problem.fallback ? " You can still send it on WhatsApp." : ""}
            </p>
          )}
          <button type="button" onClick={send} disabled={sending} className="mh-btn">
            {sending ? "Sending your order…" : "Send order to Melt House"}
          </button>
          {problem?.fallback && (
          <button type="button" onClick={sendWhatsapp} className="mh-btn mh-btn-wa">
            <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden fill="currentColor">
              <path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2Zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.3-.4.3-.4.7-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.7 11.8 11.8 0 0 0 4.5 4c1.7.7 2.3.8 3.2.6.5-.1 1.5-.6 1.7-1.2.2-.6.2-1.1.2-1.2-.1-.1-.3-.2-.5-.3Z" />
            </svg>
            Send order on WhatsApp
          </button>
          )}
        </div>
      )}
    </div>
  );
}
