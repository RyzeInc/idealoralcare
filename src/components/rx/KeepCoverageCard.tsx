"use client";

import { useState } from "react";
import { useSearchParams } from "next/navigation";
import { useConvexAuth, useQuery } from "convex/react";
import { CreditCard, Lock, ShieldCheck } from "lucide-react";
import { api } from "@/convex/_generated/api";
import { formatPrice } from "@/lib/health-plans/types";
import styles from "./rx.module.css";

const longDate = (ms: number) =>
  new Date(ms).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
const isoLongDate = (iso: string) => longDate(Date.parse(`${iso}T00:00:00Z`));
const cardName = (brand: string | null) => (brand ? brand[0].toUpperCase() + brand.slice(1) : "Card");

/**
 * KEEP YOUR COVERAGE — a payroll member saves a card so their membership
 * continues on it if their employer coverage ever ends (convex/portability.ts).
 * Optional, and shown until they save one: on the activation success screen
 * and in the member account. Renders nothing for anyone it doesn't apply to.
 */
export function KeepCoverageCard({ context }: { context: "activation" | "dashboard" }) {
  const { isAuthenticated } = useConvexAuth();
  const offer = useQuery(api.portability.myKeepCoverage, isAuthenticated ? {} : "skip");
  const params = useSearchParams();
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [replacing, setReplacing] = useState(false);

  if (!offer) return null;
  const price = formatPrice(offer.monthlyCents);
  const justSaved = params.get("card") === "saved";
  const card = offer.card && offer.status !== "removed" && offer.status !== "failed" ? offer.card : null;

  async function save() {
    if (!agreed || busy) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/stripe/save-card", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ consent: true, consentVersion: offer!.consentVersion }),
      });
      const data = await res.json();
      if (!res.ok || !data.url) throw new Error(data.error || "We couldn't open the secure card form.");
      window.location.assign(data.url);
    } catch (e) {
      setError(e instanceof Error ? e.message : "We couldn't open the secure card form.");
      setBusy(false);
    }
  }

  async function remove() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/stripe/save-card", { method: "DELETE" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "We couldn't remove your card.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "We couldn't remove your card.");
    } finally {
      setBusy(false);
    }
  }

  // Already continuing on the card: say so plainly.
  if (card && (offer.status === "continuing" || offer.status === "continued")) {
    return (
      <article className={styles.dashCard} aria-labelledby="keep-coverage-title">
        <h2 id="keep-coverage-title" className={styles.dashCardTitle}>
          <ShieldCheck size={20} aria-hidden /> Your coverage continues
        </h2>
        <p className={styles.dashMuted}>
          {offer.employerCoverageEndedOn
            ? `Your ${offer.employer} payroll coverage ended on ${isoLongDate(offer.employerCoverageEndedOn)}. `
            : `Your ${offer.employer} payroll coverage ended. `}
          Your membership continues at {price}/mo on your {cardName(card.brand)} ending {card.last4}
          {offer.firstChargeAt ? `, first charged ${longDate(offer.firstChargeAt)}` : ""}.
        </p>
      </article>
    );
  }

  const form = (
    <>
      <label className={styles.termsCheck}>
        <input type="checkbox" checked={agreed} disabled={busy} onChange={(e) => setAgreed(e.target.checked)} />
        <span>{offer.consentText}</span>
      </label>
      {error && (
        <p role="alert" className={styles.checkoutError}>
          {error}
        </p>
      )}
      <div className={styles.authActions}>
        <button type="button" className={styles.button} onClick={save} disabled={!agreed || busy}>
          <Lock size={16} aria-hidden /> {busy ? "Opening secure form…" : card ? "Save new card" : "Save a card"}
        </button>
        {card && (
          <button type="button" className={styles.textButton} onClick={() => setReplacing(false)} disabled={busy}>
            Keep my current card
          </button>
        )}
      </div>
      <p className={styles.fine}>Your card is entered on Stripe&apos;s secure page and is not charged now.</p>
    </>
  );

  if (card) {
    return (
      <article className={styles.dashCard} aria-labelledby="keep-coverage-title">
        <h2 id="keep-coverage-title" className={styles.dashCardTitle}>
          <ShieldCheck size={20} aria-hidden /> Your coverage is protected
        </h2>
        <p className={styles.dashMuted}>
          {cardName(card.brand)} ending {card.last4} is saved and isn&apos;t charged while {offer.employer} pays. If
          your {offer.employer} payroll coverage ends, your membership continues at {price}/mo on this card — we&apos;ll
          email you at least a week before the first charge.
        </p>
        {replacing ? (
          form
        ) : (
          <div className={styles.authActions}>
            <button type="button" className={styles.textButton} onClick={() => setReplacing(true)} disabled={busy}>
              <CreditCard size={16} aria-hidden /> Use a different card
            </button>
            <button type="button" className={styles.textButton} onClick={remove} disabled={busy}>
              Remove card
            </button>
          </div>
        )}
        {!replacing && error && (
          <p role="alert" className={styles.checkoutError}>
            {error}
          </p>
        )}
      </article>
    );
  }

  return (
    <article className={styles.dashCard} aria-labelledby="keep-coverage-title" data-highlight>
      <h2 id="keep-coverage-title" className={styles.dashCardTitle}>
        <ShieldCheck size={20} aria-hidden /> Keep your benefit if you ever leave {offer.employer}
      </h2>
      {justSaved ? (
        <p role="status" className={styles.dashMuted}>
          Saving your card… this takes a few seconds. Refresh if it doesn&apos;t appear.
        </p>
      ) : (
        <>
          <p className={styles.dashMuted}>
            {context === "activation" ? "One more optional step: s" : "S"}ave a card and your prescription benefit
            follows you, even if you leave {offer.employer}. It&apos;s never charged while {offer.employer} pays through
            payroll. If that ends, your membership simply continues at {price}/mo on your card.
          </p>
          {form}
        </>
      )}
    </article>
  );
}
