import { Badge } from "@/components/ui/badge";
import { SettingsSection } from "@/components/settings/kit";
import { formatDate } from "@/lib/format";

type Row = { id: string; kind: string; to: string; subject: string; status: "PENDING" | "SENT" | "FAILED"; attempt: number; sentAt: string | null; error: string | null; createdAt: string };

const KIND: Record<string, string> = {
  invite: "Invitation", "invoice.sent": "Invoice / quote", "task.assigned": "Task assigned", "task.due": "Task due",
  "entity.assigned": "Record assigned", "deal.assigned": "Deal assigned", "booking.assigned": "Booking assigned",
};

/** Settings → General (ADMIN+): delivery mode and the latest 20 emails, so failures are visible. */
export function EmailLog({ mode, from, recent, timezone }: { mode: "smtp" | "log"; from: string; recent: Row[]; timezone: string }) {
  return (
    <SettingsSection
      title="Email delivery"
      description={
        mode === "smtp" ? (
          <>Sent from <span className="font-medium text-foreground">{from}</span> as “Workspace name via NicheFlow”. Replies go to the person who sent it.</>
        ) : (
          <span className="text-amber-600 dark:text-amber-400" data-email-log-mode>Emails are only logged on the server, not delivered. Set <code>SMTP_URL</code> to send them.</span>
        )
      }
    >
      {recent.length === 0 ? (
        <p className="text-sm text-muted-foreground">No emails yet.</p>
      ) : (
        <div className="relative overflow-x-auto">
          <table className="w-full min-w-[36rem] text-sm" data-email-log>
            <caption className="sr-only">Latest emails</caption>
            <thead className="text-left text-xs text-muted-foreground">
              <tr><th className="py-2 pr-3 font-medium">When</th><th className="py-2 pr-3 font-medium">Type</th><th className="py-2 pr-3 font-medium">To</th><th className="py-2 pr-3 font-medium">Subject</th><th className="py-2 font-medium">Status</th></tr>
            </thead>
            <tbody className="divide-y">
              {recent.map((m) => (
                <tr key={m.id}>
                  <td className="whitespace-nowrap py-2 pr-3 tabular-nums">{formatDate(m.createdAt, { timezone }, true)}</td>
                  <td className="whitespace-nowrap py-2 pr-3">{KIND[m.kind] ?? m.kind}</td>
                  <td className="py-2 pr-3">{m.to}</td>
                  <td className="max-w-64 truncate py-2 pr-3" title={m.subject}>{m.subject}</td>
                  <td className="py-2">
                    <Badge variant={m.status === "SENT" ? "secondary" : "outline"} className={m.status === "FAILED" ? "border-destructive/40 text-destructive" : undefined}>
                      {m.status === "PENDING" ? (m.attempt ? `Retrying (${m.attempt})` : "Queued") : m.status === "SENT" ? "Sent" : "Failed"}
                    </Badge>
                    {m.error && m.status !== "SENT" && <p className="mt-1 max-w-64 text-xs text-muted-foreground" title={m.error}>{m.error.slice(0, 120)}</p>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </SettingsSection>
  );
}
