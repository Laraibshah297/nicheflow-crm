"use client";

import { CalendarCheck, CalendarPlus, Check, Clock, Loader2 } from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import { bookingSlotsAction, createPublicBookingAction } from "@/server/actions/public-booking.actions";

export type WidgetService = { id: string; name: string; durationMinutes: number; description: string; price: string | null };
type Booked = { status: "CONFIRMED" | "SCHEDULED"; service: string; when: string; email: string; confirmationNote: string; managePath: string };

/** Calendar dates are formatted at noon UTC so they never shift a day in the viewer's zone. */
const day = (iso: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", ...o }).format(new Date(`${iso}T12:00:00Z`));
const field = "w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900 outline-none focus:border-neutral-900 focus:ring-2 focus:ring-neutral-900/10";
const stepTitle = "flex items-center gap-2 text-base font-semibold";
const num = "grid size-6 place-items-center rounded-full bg-neutral-900 text-xs font-semibold text-white";

/**
 * The public booking flow: service → date → time → details → confirmation. Light styling like
 * the share page. Slots come from the server; the server re-checks the slot when booking.
 */
export function BookingWidget(props: { slug: string; services: WidgetService[]; dates: string[]; today: string; timezone: string; requirePhone: boolean; autoConfirm: boolean; noun: string }) {
  const uid = useId();
  const [serviceId, setServiceId] = useState(props.services.length === 1 ? props.services[0].id : "");
  const [date, setDate] = useState("");
  const [time, setTime] = useState("");
  const [slots, setSlots] = useState<string[] | null>(null);
  const [slotError, setSlotError] = useState<string | null>(null);
  const [loading, startSlots] = useTransition();
  const [pending, startBook] = useTransition();
  const [form, setForm] = useState({ name: "", email: "", phone: "", note: "", website: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [booked, setBooked] = useState<Booked | null>(null);
  const doneRef = useRef<HTMLDivElement>(null);
  const lower = props.noun.toLowerCase();
  const service = props.services.find((s) => s.id === serviceId);

  const loadSlots = (svc: string, d: string) => {
    setTime("");
    setSlots(null);
    setSlotError(null);
    if (!svc || !d) return;
    startSlots(async () => {
      const r = await bookingSlotsAction(props.slug, { serviceId: svc, date: d });
      if (r.ok) setSlots(r.data);
      else setSlotError(r.error);
    });
  };

  useEffect(() => {
    if (booked) doneRef.current?.focus();
  }, [booked]);

  const submit = () => {
    setError(null);
    const errs: Record<string, string> = {};
    if (form.name.trim().length < 2) errs.name = "Enter your name";
    if (!/^\S+@\S+\.\S+$/.test(form.email.trim())) errs.email = "Enter a valid email";
    if (props.requirePhone && !form.phone.trim()) errs.phone = "Enter your phone number";
    setErrors(errs);
    if (Object.keys(errs).length) {
      document.getElementById(`${uid}-${Object.keys(errs)[0]}`)?.focus();
      return;
    }
    startBook(async () => {
      const r = await createPublicBookingAction(props.slug, { serviceId, date, time, ...form });
      if (r.ok) {
        setBooked(r.data);
        return;
      }
      if (r.fieldErrors) {
        const fe = Object.fromEntries(Object.entries(r.fieldErrors).map(([k, v]) => [k, v[0]]));
        setErrors(fe);
      }
      setError(r.error);
      if (/taken/i.test(r.error)) loadSlots(serviceId, date);
    });
  };

  if (booked) {
    return (
      <div ref={doneRef} tabIndex={-1} className="rounded-xl border border-neutral-200 bg-white p-6 shadow-sm outline-none" data-book-confirmed={booked.status}>
        <div className="flex items-center gap-3">
          <span className="grid size-10 place-items-center rounded-full bg-lime-100 text-lime-800"><CalendarCheck className="size-5" aria-hidden /></span>
          <div>
            <h2 className="text-lg font-semibold">{booked.status === "CONFIRMED" ? "You're booked" : "Request sent"}</h2>
            <p className="text-sm text-neutral-600">
              {booked.status === "CONFIRMED" ? `Your ${lower} is confirmed.` : `The time is held for you; you'll hear back once it's confirmed.`}
            </p>
          </div>
        </div>
        <dl className="mt-5 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
          <dt className="text-neutral-500">What</dt><dd className="font-medium">{booked.service}</dd>
          <dt className="text-neutral-500">When</dt><dd className="font-medium">{booked.when}</dd>
        </dl>
        {booked.confirmationNote && <p className="mt-4 whitespace-pre-line rounded-md bg-neutral-50 px-3 py-2 text-sm text-neutral-700">{booked.confirmationNote}</p>}
        <p className="mt-4 text-sm text-neutral-600">
          We emailed a confirmation to <strong className="text-neutral-900">{booked.email}</strong> with a link to view or cancel.
        </p>
        <div className="mt-5 flex flex-wrap gap-2">
          <Link href={booked.managePath} className="inline-flex items-center rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-800" data-manage-link>
            View or cancel
          </Link>
          <a href={`${booked.managePath}/calendar.ics`} className="inline-flex items-center gap-2 rounded-md border border-neutral-300 bg-white px-4 py-2 text-sm font-medium hover:bg-neutral-50">
            <CalendarPlus className="size-4" aria-hidden /> Add to calendar
          </a>
        </div>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-4">
      <section aria-labelledby={`${uid}-s1`} className="rounded-xl border border-neutral-200 bg-white p-5 shadow-sm">
        <h2 id={`${uid}-s1`} className={stepTitle}><span className={num} aria-hidden>1</span> Choose a service</h2>
        <div role="radiogroup" aria-labelledby={`${uid}-s1`} className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
          {props.services.map((s) => {
            const on = s.id === serviceId;
            return (
              <button
                key={s.id} type="button" role="radio" aria-checked={on} data-book-service={s.id}
                onClick={() => { setServiceId(s.id); loadSlots(s.id, date); }}
                className={`rounded-lg border p-3 text-left transition-colors ${on ? "border-neutral-900 bg-neutral-50 ring-2 ring-neutral-900/10" : "border-neutral-200 hover:border-neutral-400"}`}
              >
                <span className="flex items-start justify-between gap-2">
                  <span className="font-medium">{s.name}</span>
                  {on && <Check className="size-4 shrink-0" aria-hidden />}
                </span>
                <span className="mt-1 flex flex-wrap items-center gap-x-3 text-xs text-neutral-600">
                  <span className="inline-flex items-center gap-1"><Clock className="size-3.5" aria-hidden />{s.durationMinutes} min</span>
                  {s.price && <span>{s.price}</span>}
                </span>
                {s.description && <span className="mt-1.5 block text-sm text-neutral-600">{s.description}</span>}
              </button>
            );
          })}
        </div>
      </section>

      <section aria-labelledby={`${uid}-s2`} className={`rounded-xl border border-neutral-200 bg-white p-5 shadow-sm ${service ? "" : "opacity-60"}`}>
        <h2 id={`${uid}-s2`} className={stepTitle}><span className={num} aria-hidden>2</span> Pick a date and time</h2>
        {!service ? (
          <p className="mt-2 text-sm text-neutral-600">Choose a service first.</p>
        ) : (
          <>
            <div className="relative mt-4 overflow-x-auto pb-2">
              <div role="radiogroup" aria-label="Date" className="flex gap-2">
                {props.dates.map((d) => {
                  const on = d === date;
                  return (
                    <button
                      key={d} type="button" role="radio" aria-checked={on} data-book-date={d}
                      onClick={() => { setDate(d); loadSlots(serviceId, d); }}
                      className={`flex w-16 shrink-0 flex-col items-center rounded-lg border px-2 py-2 text-center ${on ? "border-neutral-900 bg-neutral-900 text-white" : "border-neutral-200 hover:border-neutral-400"}`}
                      aria-label={day(d, { weekday: "long", day: "numeric", month: "long" })}
                    >
                      <span className={`text-[11px] uppercase ${on ? "text-neutral-300" : "text-neutral-500"}`}>{d === props.today ? "Today" : day(d, { weekday: "short" })}</span>
                      <span className="text-lg font-semibold leading-tight">{day(d, { day: "numeric" })}</span>
                      <span className={`text-[11px] ${on ? "text-neutral-300" : "text-neutral-500"}`}>{day(d, { month: "short" })}</span>
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="mt-3" aria-live="polite">
              {!date ? (
                <p className="text-sm text-neutral-600">Pick a date to see free times.</p>
              ) : loading ? (
                <p className="inline-flex items-center gap-2 text-sm text-neutral-600"><Loader2 className="size-4 animate-spin" aria-hidden /> Finding free times…</p>
              ) : slotError ? (
                <p role="alert" className="text-sm text-red-700">{slotError}</p>
              ) : slots && slots.length === 0 ? (
                <p className="text-sm text-neutral-600" data-book-no-slots>No free times on {day(date, { weekday: "long", day: "numeric", month: "long" })}. Try another day.</p>
              ) : slots ? (
                <div role="radiogroup" aria-label={`Times on ${day(date, { weekday: "long", day: "numeric", month: "long" })}`} className="grid grid-cols-3 gap-2 sm:grid-cols-5">
                  {slots.map((t) => (
                    <button
                      key={t} type="button" role="radio" aria-checked={t === time} data-book-slot={t} onClick={() => setTime(t)}
                      className={`rounded-md border px-2 py-2 text-sm font-medium tabular-nums ${t === time ? "border-neutral-900 bg-neutral-900 text-white" : "border-neutral-200 hover:border-neutral-400"}`}
                    >
                      {t}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
            <p className="mt-3 text-xs text-neutral-500">Times are in {props.timezone.replace(/_/g, " ")}.</p>
          </>
        )}
      </section>

      <section aria-labelledby={`${uid}-s3`} className={`rounded-xl border border-neutral-200 bg-white p-5 shadow-sm ${time ? "" : "opacity-60"}`}>
        <h2 id={`${uid}-s3`} className={stepTitle}><span className={num} aria-hidden>3</span> Your details</h2>
        {!time || !service ? (
          <p className="mt-2 text-sm text-neutral-600">Pick a time first.</p>
        ) : (
          <form className="mt-4 grid grid-cols-1 gap-3" noValidate onSubmit={(e) => { e.preventDefault(); submit(); }} data-book-form>
            <p className="rounded-md bg-neutral-50 px-3 py-2 text-sm">
              <strong>{service.name}</strong> · {day(date, { weekday: "long", day: "numeric", month: "long" })} at {time} · {service.durationMinutes} min
            </p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field id={`${uid}-name`} label="Full name" error={errors.name}>
                <input id={`${uid}-name`} name="name" autoComplete="name" maxLength={80} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className={field} aria-invalid={errors.name ? true : undefined} aria-describedby={errors.name ? `${uid}-name-err` : undefined} />
              </Field>
              <Field id={`${uid}-email`} label="Email" error={errors.email}>
                <input id={`${uid}-email`} name="email" type="email" autoComplete="email" maxLength={254} value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className={field} aria-invalid={errors.email ? true : undefined} aria-describedby={errors.email ? `${uid}-email-err` : undefined} />
              </Field>
              <Field id={`${uid}-phone`} label={props.requirePhone ? "Phone" : "Phone (optional)"} error={errors.phone}>
                <input id={`${uid}-phone`} name="phone" type="tel" autoComplete="tel" maxLength={30} value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className={field} aria-invalid={errors.phone ? true : undefined} aria-describedby={errors.phone ? `${uid}-phone-err` : undefined} />
              </Field>
            </div>
            <Field id={`${uid}-note`} label="Anything we should know? (optional)">
              <textarea id={`${uid}-note`} name="note" rows={3} maxLength={1000} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} className={field} />
            </Field>
            {/* Honeypot: hidden from people and assistive tech; bots fill it in. */}
            <div aria-hidden className="absolute -left-[9999px] h-px w-px overflow-hidden">
              <label htmlFor={`${uid}-website`}>Website</label>
              <input id={`${uid}-website`} name="website" tabIndex={-1} autoComplete="off" value={form.website} onChange={(e) => setForm({ ...form, website: e.target.value })} />
            </div>
            {error && <p role="alert" className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}
            <div>
              <button type="submit" disabled={pending} className="inline-flex items-center gap-2 rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-800 disabled:opacity-60" data-book-submit>
                {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
                {props.autoConfirm ? `Book ${lower}` : `Request ${lower}`}
              </button>
            </div>
            <p className="text-xs text-neutral-500">
              Your details go only to this business, to manage your {lower}. The booking system is run by NicheFlow:{" "}
              <a href="/privacy" target="_blank" rel="noopener" className="underline underline-offset-2">privacy policy</a>.
            </p>
          </form>
        )}
      </section>
    </div>
  );
}

function Field({ id, label, error, children }: { id: string; label: string; error?: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-1">
      <label htmlFor={id} className="text-sm font-medium">{label}</label>
      {children}
      {error && <p id={`${id}-err`} className="text-sm text-red-700">{error}</p>}
    </div>
  );
}
