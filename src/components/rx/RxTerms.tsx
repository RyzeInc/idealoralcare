import { RX_DISCLAIMER, RX_MEMBER_SERVICES, RX_PROGRAM_DETAILS } from "@/lib/rx/content";
import { RX_MONTHLY_CENTS } from "@/convex/lib/productSlugs";
import { DEFAULT_RX_SITE, RX_SITES, rxSiteMonthlyCents, type RxSiteKey } from "@/convex/lib/rxSites";
import { formatPrice } from "@/lib/health-plans/types";
import styles from "./rx.module.css";

/**
 * AssureVantage Rx membership terms (/MMARX/terms, /AllStaff/terms) — the same terms members
 * sign in the Rx membership agreement at checkout.
 */
export function RxTerms({ site = DEFAULT_RX_SITE }: { site?: RxSiteKey }) {
  // A client site's own price (AllStaff: $26.95), else the catalog's $19.95.
  const price = formatPrice(rxSiteMonthlyCents(RX_SITES[site], RX_MONTHLY_CENTS));
  return (
    <>
      <section className={styles.pageHero}>
        <div className={`${styles.container} ${styles.narrow}`}>
          <p className={styles.heroEyebrow}>AssureVantage Rx</p>
          <h1 className={styles.pageTitle}>Membership terms.</h1>
          <p className={styles.heroLead}>
            The terms you agree to when you enroll. You&apos;ll review and sign them in your membership agreement
            before payment.
          </p>
        </div>
      </section>
      <section className={styles.section}>
        <div className={`${styles.container} ${styles.narrow} ${styles.prose}`}>
          <p className={styles.notice}>{RX_DISCLAIMER}</p>
          <h2>Agreement</h2>
          <p>
            These terms and conditions (&quot;Terms&quot;) outline the agreement between you (&quot;Member&quot;)
            and AssureVantage Rx (&quot;Provider&quot;) regarding the AssureVantage Rx Monthly Membership Plan
            (&quot;Membership Plan&quot;). By enrolling in the Membership Plan, you acknowledge that you have read,
            understood and agree to these Terms.
          </p>
          <h2>Plan details</h2>
          <ul>
            <li>AssureVantage Rx — Member and household: {price} per month.</li>
            <li>One membership card may be used by the member and the members of their household.</li>
            {RX_PROGRAM_DETAILS.map((line) => (
              <li key={line}>{line}</li>
            ))}
            <li>
              GLP-1 and other specialty medications are offered at separate member prices, require a valid
              prescription and are paid directly to the pharmacy program.
            </li>
          </ul>
          <p>
            This Membership Plan is NOT insurance and does not satisfy ACA minimum essential coverage. The
            Membership Plan does not cover any additional medical services or treatments beyond what is explicitly
            stated in the plan documents. Pharmacy programs are provided by RxValet, a third-party organization.
            Formulary, pricing and program availability are set by RxValet and may change. Compounded medications
            are not FDA-approved.
          </p>
          <h2>Payment and billing</h2>
          <ul>
            <li>By enrolling, you authorize Provider to charge your payment method automatically each month.</li>
            <li>All charges are processed in the currency specified at the time of enrollment.</li>
            <li>It is your responsibility to ensure your payment information remains up to date.</li>
            <li>
              The billing cycle commences on the 16th day of each calendar month and continues for one calendar
              month, concluding on the 15th day of the following month.
            </li>
            <li>
              The effective date is the first day of the month following the billing cycle during which the member
              enrolled and paid for the plan.
            </li>
          </ul>
          <h2>Cancellation</h2>
          <ul>
            <li>
              To cancel, contact Member Services at {RX_MEMBER_SERVICES.phone} or {RX_MEMBER_SERVICES.email}.
            </li>
            <li>
              Cancellation requests must be received at least 30 days in advance to avoid charges for the following
              month. Requests received within less than 30 days will result in a charge for the subsequent month.
            </li>
            <li>Provider will send a confirmation email upon receipt of your cancellation request.</li>
          </ul>
          <h2>Termination or modification by Provider</h2>
          <ul>
            <li>Provider reserves the right to terminate or modify the Membership Plan with 30 days prior notice.</li>
            <li>Non-payment shall result in cancellation of the plan on the last day of the month.</li>
            <li>
              A Member is considered in default if their payment method fails and they do not provide an alternative
              method by the close of business at the end of the billing cycle.
            </li>
          </ul>
          <h2>Limitation of liability and governing law</h2>
          <p>
            Provider shall not be liable for any indirect, incidental, special, consequential or punitive damages
            arising out of the Membership Plan or its termination. Provider&apos;s liability shall be limited to the
            total amount paid by the Member during the three-month period immediately preceding the claim. These
            Terms shall be governed by and construed in accordance with the laws of the jurisdiction in which
            Provider operates.
          </p>
        </div>
      </section>
    </>
  );
}
