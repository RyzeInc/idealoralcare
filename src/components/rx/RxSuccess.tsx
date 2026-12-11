import Link from "next/link";
import { CheckCircle2, Clock, Info, Mail, Pill, Store, Truck } from "lucide-react";
import type { CheckoutConfirmation } from "@/lib/checkout-confirmation";
import { RX_BRAND } from "@/convex/lib/rxBrand";
import { RX_MEMBER_SERVICES } from "@/lib/rx/content";
import { DEFAULT_RX_SITE, type RxSiteKey } from "@/convex/lib/rxSites";
import { rxHref } from "@/lib/rx/routes";
import styles from "./rx.module.css";

const COPY: Record<CheckoutConfirmation, { icon: typeof Info; title: string; lead: string }> = {
  received: {
    icon: CheckCircle2,
    title: "Welcome to AssureVantage Rx.",
    lead: "Your payment is confirmed. Your welcome email with your member card, welcome packet and signed agreement is on its way.",
  },
  processing: {
    icon: Clock,
    title: "Your payment is processing.",
    lead: "Your enrollment was submitted. Bank payments can take a few business days to confirm; your welcome email follows once it does.",
  },
  unverified: {
    icon: Info,
    title: "Check your enrollment status.",
    lead: "We couldn’t verify a completed checkout for this account. If you enrolled, your welcome email has your member card. Otherwise, call Member Services and we’ll help.",
  },
};

/** /MMARX/success, /AllStaff/success — Stripe returns here after an AssureVantage Rx checkout. */
export function RxSuccess({
  state,
  site = DEFAULT_RX_SITE,
}: {
  state: CheckoutConfirmation;
  site?: RxSiteKey;
}) {
  const { icon: Icon, title, lead } = COPY[state];
  return (
    <>
      <section className={styles.pageHero}>
        <div className={`${styles.container} ${styles.narrow}`}>
          <span className={styles.successIcon} data-state={state}>
            <Icon size={30} aria-hidden />
          </span>
          <h1 className={styles.pageTitle}>{title}</h1>
          <p className={styles.heroLead}>{lead}</p>
          {state !== "unverified" && (
            <Link href={rxHref("dashboard", undefined, site)} className={styles.enroll}>
              Go to my account
            </Link>
          )}
        </div>
      </section>
      <section className={styles.section}>
        <div className={`${styles.container} ${styles.narrow}`}>
          <h2>What happens next</h2>
          <ol className={styles.nextSteps}>
            <li>
              <Mail size={22} aria-hidden />
              <div>
                <strong>Watch your inbox.</strong> Your welcome email includes your member card with the BIN, PCN and
                Rx Group your pharmacist needs. Your effective date is printed on the card.
              </div>
            </li>
            <li>
              <Store size={22} aria-hidden />
              <div>
                <strong>Fill at any of 70,000+ pharmacies.</strong> Show your card. One card works for everyone in
                your household.
              </div>
            </li>
            <li>
              <Truck size={22} aria-hidden />
              <div>
                <strong>Switch routine refills to mail order.</strong> After your first retail fill, RxValet contacts
                you to move ongoing medications to home delivery.
              </div>
            </li>
            <li>
              <Pill size={22} aria-hidden />
              <div>
                <strong>Share your $0 list with your doctor.</strong>{" "}
                <Link href={rxHref("medications", undefined, site)}>Search and print the medication list</Link> so prescriptions are
                written with savings in mind.
              </div>
            </li>
          </ol>
          <div className={styles.detailsCard}>
            <h2>Questions?</h2>
            <p>
              Pharmacy and prescriptions: RxValet Customer Care,{" "}
              <a href={`tel:${RX_BRAND.carePhone.replace(/\D/g, "")}`}>{RX_BRAND.carePhone}</a>.
            </p>
            <p>
              Membership and billing: Member Services,{" "}
              <a href={`tel:${RX_MEMBER_SERVICES.phone.replace(/\D/g, "")}`}>{RX_MEMBER_SERVICES.phone}</a> or{" "}
              <a href={`mailto:${RX_MEMBER_SERVICES.email}`}>{RX_MEMBER_SERVICES.email}</a>, {RX_MEMBER_SERVICES.hours}.
            </p>
          </div>
        </div>
      </section>
    </>
  );
}
