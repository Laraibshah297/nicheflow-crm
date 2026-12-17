import type { Metadata } from "next";
import Link from "next/link";
import { LegalDoc } from "@/components/marketing/legal-doc";
import { TRIAL_DAYS } from "@/config/plans";
import { siteConfig } from "@/config/site";

export const metadata: Metadata = { title: "Terms of Service", alternates: { canonical: "/terms" } };

/**
 * A sound starting point written for this product, NOT legal advice: have a lawyer in the
 * operator's jurisdiction review it before launch (docs/06 §5). Operator details come from env.
 */
export default function TermsPage() {
  const s = siteConfig();
  const mail = <a href={`mailto:${s.supportEmail}`}>{s.supportEmail}</a>;
  return (
    <LegalDoc
      title="Terms of Service"
      updated={s.legalUpdated}
      intro={
        <>
          <p>
            These terms are an agreement between <strong>{s.company}</strong> (&ldquo;we&rdquo;, &ldquo;us&rdquo;) and the person or
            organisation that creates or uses a NicheFlow account (&ldquo;you&rdquo;). By creating an account or using NicheFlow you
            agree to them. If you use NicheFlow for an organisation, you confirm you may accept these terms on its behalf.
          </p>
          <p>
            Our <Link href="/privacy" className="text-foreground underline underline-offset-4">Privacy Policy</Link> explains how we
            handle personal data and forms part of these terms.
          </p>
        </>
      }
      sections={[
        {
          id: "service",
          title: "The service",
          body: (
            <p>
              NicheFlow is an online customer relationship management service. It lets you keep records of your clients, deals,
              appointments, tasks, quotes and invoices, take bookings online, and send related emails and webhooks. We may improve
              and change features over time; we won&apos;t remove a core feature of your paid plan during a period you have paid for.
            </p>
          ),
        },
        {
          id: "accounts",
          title: "Accounts and workspaces",
          body: (
            <ul>
              <li>You must be at least 18 and give accurate sign-up details.</li>
              <li>Keep your password safe. You are responsible for activity in your account; tell us at once at {mail} if you think it has been misused.</li>
              <li>
                A workspace belongs to its owner(s). Owners and admins decide who is invited and what role each person has, and are
                responsible for removing people who should no longer have access.
              </li>
            </ul>
          ),
        },
        {
          id: "your-data",
          title: "Your data",
          body: (
            <>
              <p>
                <strong>You own the data you put into NicheFlow</strong> (&ldquo;Customer Data&rdquo;), including information about
                your own clients. You give us permission to store, process and display it only to provide the service to you, keep
                it secure and fix problems.
              </p>
              <p>
                For personal data about your clients, you are the controller and we act as your processor, following your
                instructions given through the service. You are responsible for having a lawful basis to collect and use it, for
                telling your clients how you use their data, and for any consents you need (for example before emailing them).
              </p>
              <p>
                You can export your data at any time. If you delete a workspace, its data is deleted after 30 days and removed from
                backups as they expire.
              </p>
            </>
          ),
        },
        {
          id: "acceptable-use",
          title: "Acceptable use",
          body: (
            <>
              <p>You agree not to:</p>
              <ul>
                <li>break any law, or use NicheFlow to send spam or messages people did not ask for;</li>
                <li>store data you have no right to hold, or special-category data (such as health records) unless the law allows you to and you have the safeguards it requires;</li>
                <li>try to get into other workspaces, probe or overload our systems, or get around limits or security;</li>
                <li>copy, resell or build a competing product from the service, or reverse engineer it except where the law allows.</li>
              </ul>
              <p>
                NicheFlow is not a certified electronic health record or clinical system. Don&apos;t rely on it for clinical decisions
                or as your only record of care.
              </p>
            </>
          ),
        },
        {
          id: "plans",
          title: "Plans, trial and payment",
          body: (
            <ul>
              <li>The Free plan is free, within the limits shown on our <Link href="/pricing">pricing page</Link>.</li>
              <li>New workspaces get {TRIAL_DAYS} days of the Pro plan. When the trial ends the workspace moves to Free unless you upgrade.</li>
              <li>
                Paid plans are billed per workspace, monthly or yearly in advance: online by card or PayPal where offered, or by invoice. Invoices are due within 14 days. Online payments don&apos;t renew automatically; each one buys the period shown when you pay.
                Prices exclude taxes, which you pay where they apply.
              </li>
              <li>If an invoice is unpaid 14 days after its due date we may move the workspace to Free. We will warn you first and never delete data for late payment.</li>
              <li>We may change prices with at least 30 days&apos; notice; the change applies from your next billing period.</li>
              <li>Fees already paid are not refunded, except where the law requires or we decide otherwise.</li>
            </ul>
          ),
        },
        {
          id: "availability",
          title: "Availability and support",
          body: (
            <p>
              We work to keep NicheFlow available and to fix problems quickly, but we don&apos;t promise it will be uninterrupted or
              error-free. We may need short maintenance windows, and will try to schedule them outside business hours. Support is by
              email at {mail}; Business plans get priority replies.
            </p>
          ),
        },
        {
          id: "ip",
          title: "Our property",
          body: (
            <p>
              The software, design, text and brands of NicheFlow belong to us or our licensors. These terms give you a right to use
              the service while your account is active; they don&apos;t transfer any ownership. If you send us feedback we may use it
              without obligation to you.
            </p>
          ),
        },
        {
          id: "confidentiality",
          title: "Confidentiality and security",
          body: (
            <p>
              We treat your Customer Data as confidential and protect it with appropriate technical and organisational measures,
              described in our <Link href="/privacy">Privacy Policy</Link>. Our staff access it only when needed to provide support
              you asked for, keep the service secure, or comply with the law. If we become aware of a breach affecting your data we
              will tell you without undue delay.
            </p>
          ),
        },
        {
          id: "warranty",
          title: "Disclaimer",
          body: (
            <p>
              Apart from what these terms say expressly, NicheFlow is provided &ldquo;as is&rdquo; and we give no other warranties,
              such as fitness for a particular purpose, to the extent the law allows. Nothing in these terms limits rights you have as
              a consumer that cannot be limited by law.
            </p>
          ),
        },
        {
          id: "liability",
          title: "Limitation of liability",
          body: (
            <>
              <p>
                To the extent the law allows, neither of us is liable for indirect or consequential losses, or for lost profits,
                revenue, goodwill or data that could have been avoided by keeping your own exports. Our total liability under these
                terms in any 12 months is limited to the fees you paid us in those 12 months (or {`US$100`} if you are on the Free plan).
              </p>
              <p>Nothing limits liability for death or personal injury caused by negligence, for fraud, or for anything else that cannot be limited by law.</p>
            </>
          ),
        },
        {
          id: "termination",
          title: "Ending the agreement",
          body: (
            <p>
              You can stop using NicheFlow and delete your workspace at any time from Settings. We may suspend or close an account
              that seriously or repeatedly breaks these terms, or where the law requires; where we reasonably can, we will tell you
              first and give you a chance to export your data. Sections that by their nature should continue (such as your data,
              liability and governing law) survive the end of the agreement.
            </p>
          ),
        },
        {
          id: "changes",
          title: "Changes to these terms",
          body: (
            <p>
              We may update these terms. For material changes we will email workspace owners or show a notice in the app at least 30
              days before they apply. If you keep using NicheFlow after that, the new terms apply; if you don&apos;t agree, you can
              close your account before then.
            </p>
          ),
        },
        {
          id: "law",
          title: "Governing law and contact",
          body: (
            <>
              <p>
                These terms are governed by the laws of {s.jurisdiction}, and its courts have jurisdiction, unless the law where you
                live as a consumer says otherwise.
              </p>
              <p>
                Questions? Write to {mail}
                {s.address ? <> or to {s.company}, {s.address}</> : null}.
              </p>
            </>
          ),
        },
      ]}
    />
  );
}
