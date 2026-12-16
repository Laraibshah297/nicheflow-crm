"use client";

import { Check, Copy } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import type { ActionResult } from "@/lib/utils";
import { cn } from "@/lib/utils";

export type Status = { tone: "ok" | "error"; text: string; fieldErrors?: Record<string, string[]> } | null;

/**
 * Runs a server action, keeps `pending`, shows the outcome in a polite live region and refreshes
 * server data on success. `fieldErrors` from Zod are exposed for inline messages.
 */
export function useRunner() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [status, setStatus] = useState<Status>(null);
  const run = <T,>(fn: () => Promise<ActionResult<T>>, opts: { success?: string | ((data: T) => string); onOk?: (data: T) => void; refresh?: boolean } = {}) =>
    new Promise<ActionResult<T>>((resolve) => {
      start(async () => {
        let r: ActionResult<T>;
        try {
          r = await fn();
        } catch {
          r = { ok: false, error: "The connection failed. Check your network and try again." };
        }
        if (r.ok) {
          const text = typeof opts.success === "function" ? opts.success(r.data) : opts.success;
          setStatus(text ? { tone: "ok", text } : null);
          opts.onOk?.(r.data);
          if (opts.refresh !== false) router.refresh();
        } else setStatus({ tone: "error", text: r.error, fieldErrors: r.fieldErrors });
        resolve(r);
      });
    });
  return { run, pending, status, setStatus };
}

export function StatusLine({ status, className }: { status: Status; className?: string }) {
  return (
    <p role="status" aria-live="polite" className={cn("min-h-5 text-sm", status?.tone === "error" ? "text-destructive" : "text-muted-foreground", className)}>
      {status?.text}
    </p>
  );
}

export const fieldError = (status: Status, key: string) => status?.fieldErrors?.[key]?.[0];

export function SettingsSection({ title, description, actions, children, id }: { title: string; description?: React.ReactNode; actions?: React.ReactNode; children: React.ReactNode; id?: string }) {
  const headingId = id ?? `section-${title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
  return (
    <section aria-labelledby={headingId} className="grid grid-cols-1 gap-4 rounded-xl border bg-card p-4 sm:p-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="grid gap-1">
          <h2 id={headingId} className="font-semibold">{title}</h2>
          {description && <p className="max-w-prose text-sm text-muted-foreground">{description}</p>}
        </div>
        {actions}
      </header>
      {children}
    </section>
  );
}

/** Two-step destructive button: first click arms it, second confirms; Escape or blur disarms. */
export function ConfirmButton({
  label,
  confirmLabel,
  onConfirm,
  disabled,
  size = "sm",
  ariaLabel,
}: {
  label: React.ReactNode;
  confirmLabel: string;
  onConfirm: () => void;
  disabled?: boolean;
  size?: "sm" | "default";
  ariaLabel?: string;
}) {
  const [armed, setArmed] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (armed) ref.current?.focus();
  }, [armed]);
  if (!armed)
    return (
      <Button type="button" variant="ghost" size={size} disabled={disabled} onClick={() => setArmed(true)} aria-label={ariaLabel}>
        {label}
      </Button>
    );
  return (
    <span className="inline-flex items-center gap-1" onKeyDown={(e) => e.key === "Escape" && setArmed(false)}>
      <Button
        ref={ref}
        type="button"
        variant="destructive"
        size={size}
        disabled={disabled}
        onClick={() => {
          setArmed(false);
          onConfirm();
        }}
      >
        {confirmLabel}
      </Button>
      <Button type="button" variant="ghost" size={size} onClick={() => setArmed(false)}>
        Cancel
      </Button>
    </span>
  );
}

export function Switch({ checked, onChange, label, disabled, id }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean; id?: string }) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        "relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50",
        checked ? "border-primary bg-primary" : "border-input bg-secondary",
      )}
    >
      <span aria-hidden className={cn("inline-block size-3.5 rounded-full bg-background shadow transition-transform", checked ? "translate-x-4" : "translate-x-0.5")} />
    </button>
  );
}

export function CheckboxField({ id, label, checked, onChange, hint, disabled }: { id: string; label: string; checked: boolean; onChange: (v: boolean) => void; hint?: string; disabled?: boolean }) {
  return (
    <label htmlFor={id} className="flex items-start gap-2 text-sm">
      <input id={id} type="checkbox" className="mt-0.5 size-4 accent-primary" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span className="grid gap-0.5">
        <span>{label}</span>
        {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
      </span>
    </label>
  );
}

export function CopyButton({ text, label = "Copy", className }: { text: string; label?: string; className?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className={className}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        } catch {
          setCopied(false);
        }
      }}
    >
      {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
      <span aria-live="polite">{copied ? "Copied" : label}</span>
    </Button>
  );
}
