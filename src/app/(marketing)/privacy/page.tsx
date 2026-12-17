import type { Metadata } from "next";
import Link from "next/link";
import { LegalDoc } from "@/components/marketing/legal-doc";
import { siteConfig } from "@/config/site";

export const metadata: Metadata = { title: "Privacy Policy", alternates: { canonical: "/privacy" } };

/**
 * Describes what the code actually does (cookies, retention, processors). Keep it in step with the
 * product, and have it reviewed for the operator's jurisdiction before launch (docs/06 §5).
 */
export default function PrivacyPage() {
  const s = siteConfig();
  const mail = <a href={`mailto:${s.supportEmail}`}>{s.supportEmail}</a>;
  return (
    <LegalDoc
      title="Privacy Policy"
      updated={s.legalUpdated}
      intro={
        <>
          <p>
            This policy explains what personal data <strong>{s.company}</strong> handles when you use NicheFlow, why, and the
            choices you have. We collect as little as we need to run the service, we don&apos;t sell personal data, and we don&apos;t
            use advertising or tracking cookies.
          </p>
          <p>
            Two kinds of people matter here: <strong>our customers</strong> (businesses and their team members who use NicheFlow)
            and <strong>their clients</strong> (the patients, car owners, buyers and others whose details a business keeps in
            NicheFlow or who book through a business&apos;s booking page).
          </p>
        </>
      }
      sections={[
        {
          id: "roles",
          title: "Who is responsible",
          body: (
            <>
              <p>
                For account data about our customers and their team members, {s.company} is the controller.
              </p>
              <p>
                For data a business keeps about its own clients, <strong>that business is the controller</strong> and we process it
                only on its instructions, to provide the service (see our <Link href="/terms">Terms</Link>). If you are a client of a
                business that uses NicheFlow, please contact that business first about your data; we will help them answer you.
              </p>
            </>
          ),
        },
        {
          id: "collect",
          title: "What we collect",
          body: (
            <ul>
              <li><strong>Account details:</strong> name, email address, password (stored only as a secure hash) and, if you sign in with Google, your Google account&apos;s name and email.</li>
              <li><strong>Workspace content:</strong> whatever you and your team enter or import: records, deals, bookings, tasks, notes, quotes and invoices, and files of settings.</li>
              <li><strong>Booking page submissions:</strong> the name, email, phone and note a client enters when booking, and their choice of service and time.</li>
              <li><strong>Usage and security data:</strong> an audit trail of changes in a workspace, sign-in attempts, and IP addresses used for rate limiting and abuse prevention.</li>
              <li><strong>Emails we send for you:</strong> invitations, password resets, notifications, booking confirmations and reminders, invoices and quotes.</li>
              <li><strong>Online payments:</strong> when a plan or an invoice is paid by card or PayPal, the payment details are entered on Stripe&apos;s or PayPal&apos;s own page, never on ours. We keep only the amount, currency, status, the provider&apos;s payment reference and the payer&apos;s email as the provider reports it.</li>
              <li><strong>Messages you send us</strong> for support or billing.</li>
            </ul>
          ),
        },
        {
          id: "use",
          title: "How we use it",
          body: (
            <ul>
              <li>To provide the service: show your data to your team, send the emails and webhooks you set up, take bookings. (Performance of our contract with you.)</li>
              <li>To keep it secure: rate limits, lockouts after failed sign-ins, audit trails, investigating abuse. (Our legitimate interest in a safe service, and legal obligations.)</li>
              <li>To bill paid plans and keep accounting records. (Contract and legal obligations.)</li>
              <li>To tell you about important changes to the service or these terms. We send marketing emails only if you opt in, and every one has an unsubscribe link.</li>
            </ul>
          ),
        },
        {
          id: "cookies",
          title: "Cookies",
          body: (
            <>
              <p>We use only cookies that are strictly necessary, so we don&apos;t show a cookie banner:</p>
              <ul>
                <li><strong>Session cookie</strong> (set by our sign-in system): keeps you signed in. It is HTTP-only and expires when you sign out or after 30 days.</li>
                <li><strong>CSRF and callback cookies</strong> used during sign-in.</li>
                <li><strong>Last workspace</strong> (<code>nf_last_ws</code>): remembers which workspace to open next time.</li>
              </ul>
              <p>Your light or dark theme choice is stored in your browser&apos;s local storage, not sent to us. We use no analytics or advertising cookies.</p>
            </>
          ),
        },
        {
          id: "sharing",
          title: "Who we share it with",
          body: (
            <>
              <p>We don&apos;t sell or rent personal data. We share it only with:</p>
              <ul>
                <li><strong>Service providers</strong> that run parts of NicheFlow for us under contracts that require confidentiality and security: our hosting and database provider, and our email delivery provider. We will give you the current list on request at {mail} and tell customers before adding a new one.</li>
                <li><strong>Payment providers:</strong> Stripe and PayPal process plan payments to us as independent controllers under their own privacy policies; we send them the amount, a description and, where we have it, the payer&apos;s email.</li>
                <li><strong>Systems you connect:</strong> if a workspace sets up webhooks or API keys, the data in those events goes where the workspace sends it. If a workspace connects its own Stripe or PayPal account, invoice payments by its clients go to that account, with the invoice amount, number and the client&apos;s email.</li>
                <li><strong>Authorities</strong>, when the law requires it. We push back on requests that are not valid and tell the affected customer unless the law forbids it.</li>
                <li>A buyer or successor if our business is sold, under this same policy.</li>
              </ul>
            </>
          ),
        },
        {
          id: "transfers",
          title: "International transfers",
          body: (
            <p>
              Our providers may process data in other countries. Where data leaves the UK or European Economic Area, we rely on
              adequacy decisions or standard contractual clauses so it keeps the same protection.
            </p>
          ),
        },
        {
          id: "retention",
          title: "How long we keep it",
          body: (
            <ul>
              <li>Workspace data: while the workspace exists. Deleted records and deleted workspaces are kept for 30 days so they can be restored, then permanently deleted.</li>
              <li>Copies of emails we sent: 30 days.</li>
              <li>Rate-limit counters and password-reset links: about a day.</li>
              <li>Read in-app notifications: pruned automatically after a period.</li>
              <li>Backups: overwritten on a rolling basis, at most 30 days.</li>
              <li>Billing records: as long as tax law requires.</li>
            </ul>
          ),
        },
        {
          id: "security",
          title: "How we protect it",
          body: (
            <ul>
              <li>All traffic is encrypted in transit (HTTPS with HSTS).</li>
              <li>Each workspace&apos;s data is separated and access is checked on every request, with roles that limit what each person can do.</li>
              <li>Passwords are hashed; webhook secrets and share links are encrypted or stored only as hashes.</li>
              <li>Changes are recorded in an audit trail; sign-in and public forms are rate limited.</li>
              <li>Only a small number of authorised staff can reach production systems.</li>
            </ul>
          ),
        },
        {
          id: "rights",
          title: "Your rights",
          body: (
            <>
              <p>
                Depending on where you live, you can ask to access, correct, export or delete your personal data, or object to or
                restrict how we use it. You can change your name and password in the app, owners can export a workspace&apos;s data
                and delete it, and anything else can be requested at {mail}. We answer within one month.
              </p>
              <p>
                If you are a client of a business that uses NicheFlow, ask that business directly; if you can&apos;t reach them,
                write to us and we will pass your request on. You can also complain to your data protection authority.
              </p>
            </>
          ),
        },
        {
          id: "children",
          title: "Children",
          body: <p>NicheFlow accounts are for adults using it for work. Businesses may hold data about minors (for example a child&apos;s dental appointment) as controllers, under their own legal obligations.</p>,
        },
        {
          id: "changes",
          title: "Changes and contact",
          body: (
            <p>
              We will post changes here and, for important ones, email workspace owners first. Questions or requests: {mail}
              {s.address ? <> or {s.company}, {s.address}</> : null}.
            </p>
          ),
        },
      ]}
    />
  );
}
