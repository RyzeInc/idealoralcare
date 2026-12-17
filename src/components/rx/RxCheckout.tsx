"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useRef, useState, type ReactNode } from "react";
import { SignOutButton, useUser } from "@clerk/nextjs";
import { useConvexAuth, useMutation } from "convex/react";
import { Check, CreditCard, Landmark, Lock, ShieldCheck } from "lucide-react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { CheckoutIntake } from "@/components/checkout/CheckoutIntake";
import { AgentRepCodeSelector } from "@/components/health/AgentRepCodeSelector";
import { EssentialsMembershipModal } from "@/components/legal";
import { InlineAuth } from "@/app/newideal/checkout/page.client";
import { checkoutAddress, type CheckoutProfile } from "@/lib/checkout-profile";
import { formatPrice } from "@/lib/health-plans/types";
import { RX_INCLUSIONS } from "@/convex/lib/rxCatalog";
import { RX_MONTHLY_CENTS } from "@/convex/lib/productSlugs";
import { rxSiteMonthlyCents } from "@/convex/lib/rxSites";
import { RX_BRAND } from "@/convex/lib/rxBrand";
import { RX_DISCLAIMER } from "@/lib/rx/content";
import { EnrollButton, EnrollmentDate, useRxProduct } from "./EnrollButton";
import { useRxSite } from "./useRxSite";
import styles from "./rx.module.css";

type PaymentMethod = "card" | "ach";

export function Step({
  number,
  title,
  done,
  children,
}: {
  number: number;
  title: string;
  done?: boolean;
  children: ReactNode;
}) {
  return (
    <section className={styles.checkoutStep} aria-labelledby={`rx-step-${number}`}>
      <h2 id={`rx-step-${number}`}>
        <span className={styles.checkoutStepNum} data-done={done || undefined}>
          {done ? <Check size={16} aria-hidden /> : number}
        </span>
        {title}
      </h2>
      {children}
    </section>
  );
}

/**
 * AssureVantage Rx checkout (/MMARX/checkout, /AllStaff/checkout). The same enrollment flow as
 * every AssureVantage retail membership — review, payment method, inline
 * account, member details, advisor, signed agreement, then Stripe — for the
 * one Rx membership, inside the standalone Rx site.
 */
export function RxCheckout() {
  const params = useSearchParams();
  const { site, href } = useRxSite();
  const { product, loading, monthly } = useRxProduct();
  const { user, isLoaded, isSignedIn } = useUser();
  const { isAuthenticated } = useConvexAuth();
  const saveAgreement = useMutation(api.legal.membershipAgreements.createMembershipAgreement);

  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("card");
  const [intake, setIntake] = useState<{ userId: string; profile: CheckoutProfile } | null>(null);
  const [referralCode, setReferralCode] = useState<string>(
    site.repCode || params.get("ref")?.trim() || "",
  );
  const [signature, setSignature] = useState<{ key: string; image: string } | null>(null);
  const [signing, setSigning] = useState(false);
  const [termsKey, setTermsKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submitting = useRef(false);

  const profile = intake && intake.userId === user?.id ? intake.profile : null;
  const canSign = Boolean(isSignedIn && isAuthenticated && profile && product);
  // The site's own price (AllStaff: $26.95), else the catalog price once
  // loaded, else the published $19.95. The server charges the same amount.
  const charge = rxSiteMonthlyCents(
    site,
    product
      ? paymentMethod === "ach"
        ? product.pricing.monthlyACHCents
        : product.pricing.monthlyCardCents
      : RX_MONTHLY_CENTS,
  );
  // Any change to who is enrolling, how they pay or the price needs a fresh signature.
  const signatureKey = JSON.stringify([user?.id, profile, product?._id, paymentMethod, charge]);
  const signed = signature?.key === signatureKey;
  const termsAccepted = termsKey === signatureKey;
  const canPay = canSign && signed && termsAccepted && !busy;
  const memberName = profile ? `${profile.firstName} ${profile.lastName}` : user?.fullName || "";
  const email = user?.primaryEmailAddress?.emailAddress || "";

  async function pay() {
    if (!canPay || !user || !profile || !product || !signature || submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      let agreementId: string;
      try {
        const saved = await saveAgreement({
          productId: product._id as Id<"catalogProducts">,
          userId: user.id,
          memberId: user.id,
          memberName,
          memberAddress: checkoutAddress(profile),
          email,
          planName: product.name,
          groupCode: site.group?.code ?? "",
          term: "Monthly",
          classification: "AssureVantage Rx",
          paymentMode: paymentMethod === "ach" ? "Bank Transfer (ACH)" : "Credit/Debit Card",
          periodicCharge: formatPrice(charge),
          processingFee: "$0.00",
          membershipTermsAgreed: true,
          termsAndConditionsAgreed: true,
          memberSignature: signature.image,
          signatureTimestamp: Date.now(),
        });
        agreementId = saved.agreementId;
      } catch {
        throw new Error("We couldn’t save your signed agreement. Please try again. No payment has been started.");
      }
      const response = await fetch("/api/stripe/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          planId: product._id,
          additionalPlanIds: [],
          cadence: "monthly",
          paymentMethod,
          siteSlug: "assurevantage",
          // Which Rx site: payment returns here and the member joins its client group.
          rxSite: site.key,
          referralCode: referralCode || undefined,
          memberProfile: profile,
          agreementIds: [agreementId],
          successUrl: `${window.location.origin}${href("success")}?session_id={CHECKOUT_SESSION_ID}`,
          cancelUrl: `${window.location.origin}${href("checkout")}`,
        }),
      });
      const data = await response.json();
      if (!response.ok || !data.url) throw new Error(data.error || "We couldn’t start payment. Please try again.");
      window.location.assign(data.url);
    } catch (e) {
      setError(e instanceof Error ? e.message : "We couldn’t start payment. Please try again.");
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  if (!loading && !product) {
    return (
      <section className={styles.section}>
        <div className={`${styles.container} ${styles.narrow}`}>
          <h1 className={styles.checkoutTitle}>Enrollment opens soon.</h1>
          <p>
            AssureVantage Rx enrollment isn&apos;t open yet. Leave your email or mobile number and we&apos;ll tell you
            the moment it opens. Questions? Call RxValet Customer Care at{" "}
            <a href={`tel:${RX_BRAND.carePhone.replace(/\D/g, "")}`}>{RX_BRAND.carePhone}</a>.
          </p>
          <EnrollmentDate tone="light" />
          <div className={styles.heroActions}>
            <EnrollButton />
            <Link href={href("home")} className={styles.textLink}>
              Back to AssureVantage Rx
            </Link>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className={styles.checkoutSection}>
      <div className={`${styles.container} ${styles.checkoutLayout}`}>
        <div>
          <p className={styles.eyebrow}>Secure enrollment</p>
          <h1 className={styles.checkoutTitle}>Enroll your household in AssureVantage Rx.</h1>
          <p className={styles.checkoutLead}>
            Create your account, confirm your details and sign your membership agreement. You&apos;ll enter
            payment details on Stripe&apos;s secure page.
          </p>
          {site.activation && (
            <p className={styles.fine}>
              On {site.activation.employer} payroll deduction? Don&apos;t pay here —{" "}
              <Link href={href("activate")} className={styles.textLink}>
                activate with your employee ID
              </Link>{" "}
              instead.
            </p>
          )}

          <Step number={1} title="Your membership" done>
            <div className={styles.planLine}>
              <div>
                <strong>AssureVantage Rx — Member + household</strong>
                <span>Prescription savings powered by RxValet · billed monthly</span>
              </div>
              <span className={styles.planLinePrice}>
                {formatPrice(charge)}
                <small>/mo</small>
              </span>
            </div>
            <ul className={styles.checkList}>
              {RX_INCLUSIONS.slice(0, 4).map((line) => (
                <li key={line}>
                  <Check size={18} aria-hidden />
                  {line}
                </li>
              ))}
            </ul>
          </Step>

          <Step number={2} title="Payment method" done>
            <div className={styles.payChoices} role="group" aria-label="Payment method">
              {(
                [
                  ["card", "Credit or debit card", CreditCard],
                  ["ach", "Bank account (ACH)", Landmark],
                ] as const
              ).map(([method, label, Icon]) => (
                <button
                  key={method}
                  type="button"
                  aria-pressed={paymentMethod === method}
                  disabled={busy}
                  onClick={() => setPaymentMethod(method)}
                >
                  <Icon size={20} aria-hidden />
                  <span>{label}</span>
                  {paymentMethod === method && <Check size={18} aria-hidden />}
                </button>
              ))}
            </div>
            <p className={styles.fine}>You&apos;ll enter your card or bank details on the next, secure page.</p>
          </Step>

          <Step number={3} title="Your account & details" done={!!profile}>
            {!isLoaded ? (
              <p role="status">Loading account options…</p>
            ) : isSignedIn ? (
              <div className={styles.signedIn}>
                <p>
                  Signed in as <strong>{user?.fullName || email}</strong>
                </p>
                <SignOutButton redirectUrl={href("checkout")}>
                  <button type="button" className={styles.textButton} disabled={busy}>
                    Use a different account
                  </button>
                </SignOutButton>
              </div>
            ) : (
              <div className="health-landing">
                <p>Create an account or sign in. Your enrollment stays on this page.</p>
                <InlineAuth />
              </div>
            )}
            {isSignedIn && user && (
              <CheckoutIntake
                key={user.id}
                userId={user.id}
                email={email}
                firstName={user.firstName}
                lastName={user.lastName}
                onReset={() => setIntake(null)}
                onComplete={(confirmed) => setIntake({ userId: user.id, profile: confirmed })}
              />
            )}
          </Step>

          <Step number={4} title="Your advisor" done={!!referralCode}>
            {site.repCode ? (
              <p>
                Your enrollment is credited to {site.advisorLabel} (code <strong>{site.repCode}</strong>).
              </p>
            ) : (
              <AgentRepCodeSelector
                referralCode={referralCode || undefined}
                onReferralCodeChange={setReferralCode}
                lockedFromUrl={!!params.get("ref")}
              />
            )}
          </Step>

          <Step number={5} title="Agreement & terms" done={signed && termsAccepted}>
            <div className={styles.agreementRow}>
              <div>
                <strong>AssureVantage Rx membership agreement</strong>
                <span>{signed ? "Signed" : "Review the terms and sign with your finger or mouse."}</span>
              </div>
              <button
                type="button"
                className={signed ? styles.textButton : styles.button}
                disabled={!canSign || busy}
                onClick={() => setSigning(true)}
              >
                {signed ? "Review again" : "Review & sign"}
              </button>
            </div>
            {!canSign && (
              <p className={styles.fine}>Finish Step 3 to sign the agreement in your own name.</p>
            )}
            <label className={styles.termsCheck}>
              <input
                type="checkbox"
                checked={termsAccepted}
                disabled={!canSign || busy}
                onChange={(e) => setTermsKey(e.target.checked ? signatureKey : "")}
              />
              <span>
                I understand AssureVantage Rx is a prescription savings membership, <strong>not insurance</strong>,
                and I accept the{" "}
                <Link href={href("terms")} target="_blank">
                  membership terms
                </Link>
                .
              </span>
            </label>
            {error && (
              <p role="alert" className={styles.checkoutError}>
                {error}
              </p>
            )}
          </Step>
        </div>

        <aside className={styles.checkoutSummary} aria-label="Order summary">
          <h2>Order summary</h2>
          <div className={styles.summaryLine}>
            <span>AssureVantage Rx — Household</span>
            <strong>{formatPrice(charge)}</strong>
          </div>
          <div className={`${styles.summaryLine} ${styles.summaryTotal}`}>
            <span>Due today</span>
            <strong>{formatPrice(charge)}</strong>
          </div>
          <p className={styles.fine}>Renews monthly at {monthly}/mo until canceled. Covers everyone in your household.</p>
          <ul className={styles.summaryChecklist}>
            <li data-done={isSignedIn || undefined}>Account ready</li>
            <li data-done={!!profile || undefined}>Member details confirmed</li>
            <li data-done={signed || undefined}>Agreement signed</li>
            <li data-done={termsAccepted || undefined}>Terms accepted</li>
          </ul>
          <button type="button" className={styles.enroll} onClick={pay} disabled={!canPay}>
            <Lock size={17} aria-hidden />
            {busy ? "Opening secure payment…" : "Continue to secure payment"}
          </button>
          <p className={styles.secureNote}>
            <ShieldCheck size={16} aria-hidden /> Payments processed by Stripe. Nothing is charged until you confirm
            on the next page.
          </p>
          <p className={styles.fine}>{RX_DISCLAIMER}</p>
        </aside>
      </div>

      {signing && canSign && (
        <EssentialsMembershipModal
          key={signatureKey}
          isOpen
          program="rx"
          onClose={() => setSigning(false)}
          onAccept={(image) => {
            setSignature({ key: signatureKey, image });
            setSigning(false);
          }}
          memberData={{
            memberName,
            email,
            planName: "AssureVantage Rx — Member + household",
            periodicChargeCents: charge,
          }}
        />
      )}
    </section>
  );
}
