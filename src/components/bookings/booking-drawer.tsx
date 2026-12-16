"use client";

import { CalendarCheck, CalendarX, Check, Loader2, Pencil, RotateCcw, Trash2, UserX } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { CustomFieldDetails, Row, useDrawerUrl } from "@/components/crm/record-panels";
import { useNiche } from "@/components/providers/niche-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Sheet } from "@/components/ui/sheet";
import { formatDate } from "@/lib/format";
import { can } from "@/lib/rbac";
import { BOOKING_STATUS_LABEL, type BookingStatus } from "@/lib/validation/bookings";
import { deleteBookingAction, setBookingStatusAction } from "@/server/actions/booking.actions";
import type { BookingView } from "@/server/services/booking.service";
import { BookingForm, type BookingPrefill } from "./booking-form";

export type BookingDrawerMode = { kind: "view"; booking: BookingView } | { kind: "new"; prefill: BookingPrefill };

const CLEAR = { open: null, new: null, entity: null, date: null, time: null, resource: null } as const;

export function BookingDrawer({ mode }: { mode: BookingDrawerMode | null }) {
  const { t } = useNiche();
  const nav = useDrawerUrl();
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [, startRefresh] = useTransition();
  const booking = mode?.kind === "view" ? mode.booking : null;
  const close = () => {
    setEditing(false);
    router.push(nav.hrefWith(CLEAR), { scroll: false });
  };

  return (
    <Sheet
      open={mode !== null}
      onClose={close}
      title={mode?.kind === "new" ? t.action("new", "booking") : editing && booking ? `Edit ${booking.title}` : (booking?.title ?? "")}
      description={booking && !editing ? (
        <span className="flex flex-wrap items-center gap-1.5">
          <StatusBadge status={booking.status} />
          {booking.source === "booking_page" && <Badge variant="outline" data-booking-online title="Booked by the client on the public booking page">Booked online</Badge>}
          {booking.reminderSentAt && <Badge variant="secondary" data-booking-reminded title={`Client reminder sent ${new Date(booking.reminderSentAt).toLocaleString()}`}>Reminder sent</Badge>}
        </span>
      ) : undefined}
    >
      {mode?.kind === "new" && (
        <BookingForm
          key={`${mode.prefill.entityId}-${mode.prefill.date}-${mode.prefill.time}`}
          prefill={mode.prefill}
          onCancel={close}
          onSaved={(id) => router.push(nav.hrefWith({ ...CLEAR, open: id }), { scroll: false })}
        />
      )}
      {booking && editing && (
        <BookingForm
          initial={booking}
          onCancel={() => setEditing(false)}
          onSaved={() =>
            startRefresh(() => {
              router.refresh();
              setEditing(false);
            })
          }
        />
      )}
      {booking && !editing && <BookingDetails key={booking.id} booking={booking} onEdit={() => setEditing(true)} onDeleted={close} />}
    </Sheet>
  );
}

export function StatusBadge({ status }: { status: BookingStatus }) {
  const variant = status === "CONFIRMED" ? "lime" : status === "SCHEDULED" ? "outline" : "secondary";
  return <Badge variant={variant} className={status === "CANCELLED" ? "line-through" : undefined}>{BOOKING_STATUS_LABEL[status]}</Badge>;
}

function BookingDetails({ booking, onEdit, onDeleted }: { booking: BookingView; onEdit: () => void; onDeleted: () => void }) {
  const { t, workspace, role } = useNiche();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const w = `/w/${workspace.slug}`;

  const setStatus = (status: BookingStatus) =>
    startTransition(async () => {
      setError(null);
      const r = await setBookingStatusAction(workspace.slug, booking.id, status);
      if (!r.ok) setError(r.error);
      else router.refresh();
    });

  const actions: Array<{ status: BookingStatus; label: string; icon: typeof Check; show: boolean }> = [
    { status: "CONFIRMED", label: "Confirm", icon: CalendarCheck, show: booking.status === "SCHEDULED" },
    { status: "COMPLETED", label: "Mark completed", icon: Check, show: booking.status === "SCHEDULED" || booking.status === "CONFIRMED" },
    { status: "NO_SHOW", label: "No-show", icon: UserX, show: booking.status === "SCHEDULED" || booking.status === "CONFIRMED" },
    { status: "CANCELLED", label: "Cancel", icon: CalendarX, show: booking.status !== "CANCELLED" && booking.status !== "COMPLETED" },
    { status: "SCHEDULED", label: "Restore", icon: RotateCcw, show: booking.status === "CANCELLED" || booking.status === "NO_SHOW" },
  ];

  return (
    <div className="grid gap-6 p-5">
      <dl className="grid gap-4 sm:grid-cols-2">
        <Row label="When" value={<>{formatDate(booking.startsAt, { timezone: workspace.timezone })}<br />{booking.startTime}–{booking.endTime} · {booking.durationMinutes} min</>} />
        <Row label="Resource" value={booking.resource ?? "—"} />
        <Row label={t("entity.singular")} value={<Link className="text-primary hover:underline" href={`${w}/entities?open=${booking.entity.id}`}>{booking.entity.name}</Link>} />
        <Row label="Assigned to" value={booking.assignee?.name ?? "—"} />
        {booking.deal && <Row label={t("deal.singular")} value={<Link className="text-primary hover:underline" href={`${w}/pipeline?open=${booking.deal.id}`}>{booking.deal.title}</Link>} />}
        {booking.entity.phone && <Row label="Phone" value={<a className="hover:text-primary" href={`tel:${booking.entity.phone}`}>{booking.entity.phone}</a>} />}
        {booking.notes && <div className="sm:col-span-2"><Row label="Notes" value={<span className="whitespace-pre-wrap">{booking.notes}</span>} /></div>}
      </dl>
      <CustomFieldDetails target="BOOKING" data={booking.customData} />

      <div className="grid gap-2 border-t pt-4">
        <p className="text-xs font-medium text-muted-foreground">Status</p>
        <div className="flex flex-wrap gap-2">
          {actions.filter((a) => a.show).map((a) => (
            <Button key={a.status} type="button" size="sm" variant={a.status === "CANCELLED" ? "ghost" : "outline"} disabled={pending} onClick={() => setStatus(a.status)}>
              <a.icon aria-hidden /> {a.label}
            </Button>
          ))}
          {pending && <Loader2 className="size-4 animate-spin self-center" aria-label="Saving" />}
        </div>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      </div>

      <div className="flex flex-wrap justify-between gap-2 border-t pt-4">
        <Button type="button" variant="outline" onClick={onEdit}><Pencil aria-hidden /> Edit</Button>
        {can(role, "records.delete") &&
          (confirmDelete ? (
            <span className="flex items-center gap-2">
              <Button type="button" variant="ghost" onClick={() => setConfirmDelete(false)}>Keep</Button>
              <Button
                type="button"
                variant="destructive"
                disabled={pending}
                onClick={() =>
                  startTransition(async () => {
                    const r = await deleteBookingAction(workspace.slug, booking.id);
                    if (r.ok) onDeleted();
                    else setError(r.error);
                  })
                }
              >
                Delete {t("booking.singular", { case: "lower" })}
              </Button>
            </span>
          ) : (
            <Button type="button" variant="ghost" onClick={() => setConfirmDelete(true)}><Trash2 aria-hidden /> Delete</Button>
          ))}
      </div>
    </div>
  );
}
