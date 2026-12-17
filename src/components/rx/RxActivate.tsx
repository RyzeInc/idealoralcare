"use client";

import Link from "next/link";
import { useEffect, useId, useState, type FormEvent } from "react";
import { SignOutButton, useUser } from "@clerk/nextjs";
import { useConvexAuth, useMutation, useQuery } from "convex/react";
import { ArrowRight, BadgeCheck, Check, IdCard, Loader2, ShieldCheck } from "lucide-react";
import { api } from "@/convex/_generated/api";
import { ENTRY_COOKIE, decodeEntry } from "@/convex/lib/entryTracking";
import { RX_INCLUSIONS } from "@/convex/lib/rxCatalog";
import { RX_BRAND } from "@/convex/lib/rxBrand";
import { InlineAuth } from "@/app/newideal/checkout/page.client";
import { errorText } from "@/lib/convex-error-text";
import { RX_DISCLAIMER } from "@/lib/rx/content";
import { Step } from "./RxCheckout";
import { useRxSite } from "./useRxSite";
import { useRxProduct } from "./EnrollButton";
import { KeepCoverageCard } from "./KeepCoverageCard";
import styles from "./rx.module.css";

/** The matched employee, kept for this tab so it survives creating an account or a Google sign-in. */
type Matched = { ticket: string; firstName: string; expiresAt: number };
const TICKET_MINUTES = 30;

function storageKey(site: string) {
  return `rx-activation:${site}`;
}

function readMatched(site: string): Matched | null {
  try {
    const raw = window.sessionStorage.getItem(storageKey(site));
    const parsed = raw ? (JSON.parse(raw) as Matched) : null;
    return parsed && parsed.expiresAt > Date.now() ? parsed : null;
  } catch {
    return null;
  }
}

function writeMatched(site: string, value: Matched | null) {
  try {
    if (value) window.sessionStorage.setItem(storageKey(site), JSON.stringify(value));
    else window.sessionStorage.removeItem(storageKey(site));
  } catch {
    // Storage disabled: the match lives in memory for this page only.
  }
}

function entryFromCookie() {
  const match = document.cookie.match(new RegExp(`(?:^|; )${ENTRY_COOKIE}=([^;]*)`));
  return decodeEntry(match?.[1]) ?? undefined;
}

const tel = (phone: string) => `tel:${phone.replace(/\D/g, "")}`;

/**
 * /AllStaff/activate — an employee activates their employer's AssureVantage Rx
 * benefit: (1) employee ID from HR + date of birth, matched to the employer's
 * eligibility file; (2) create a login or sign in, inline on assurevantage.com;
 * (3) confirm. The employer pays through payroll deduction, so there is no
 * payment step. See convex/groupActivation.ts.
 */
export function RxActivate() {
  const { site, href: rxHref } = useRxSite();
  // The employer as its staff know it (convex/lib/rxSites.ts `activation`).
  const employer = site.activation?.employer ?? site.partner?.name ?? "your employer";
  // The site's price, which is also what payroll deducts (AllStaff: $26.95).
  const { monthly } = useRxProduct();
  const ids = useId();
  const status = useQuery(api.groupActivation.siteStatus, { site: site.key });
  const verify = useMutation(api.groupActivation.verify);
  const activate = useMutation(api.groupActivation.activate);
  const { user, isLoaded, isSignedIn } = useUser();
  const { isAuthenticated } = useConvexAuth();

  const [matched, setMatched] = useState<Matched | null>(null);
  const [already, setAlready] = useState<string | null>(null);
  const [employeeId, setEmployeeId] = useState("");
  const [dob, setDob] = useState("");
  const [understood, setUnderstood] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState<{ memberId: string } | null>(null);

  // Pick the match back up after an account was created or Google returned here.
  useEffect(() => {
    const saved = readMatched(site.key);
    if (saved) setMatched(saved);
  }, [site.key]);

  async function submitId(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await verify({ site: site.key, employeeId, dateOfBirth: dob });
      if (!result.ok) {
        setError(result.message);
      } else if (result.alreadyActivated) {
        setAlready(result.firstName);
      } else {
        const next = { ticket: result.ticket, firstName: result.firstName, expiresAt: Date.now() + TICKET_MINUTES * 60_000 };
        writeMatched(site.key, next);
        setMatched(next);
        setEmployeeId("");
        setDob("");
      }
    } catch (err) {
      setError(errorText(err) || "We couldn't check that just now. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  async function confirm() {
    if (!matched || busy || !understood) return;
    setBusy(true);
    setError("");
    try {
      const result = await activate({ site: site.key, ticket: matched.ticket, entry: entryFromCookie() });
      writeMatched(site.key, null);
      setDone({ memberId: result.memberId });
    } catch (err) {
      const message = errorText(err) || "We couldn't activate your benefit just now. Please try again.";
      setError(message);
      if (/expired/i.test(message)) {
        writeMatched(site.key, null);
        setMatched(null);
      }
    } finally {
      setBusy(false);
    }
  }

  function startOver() {
    writeMatched(site.key, null);
    setMatched(null);
    setAlready(null);
    setError("");
  }

  if (status === null || status?.open === false) {
    return (
      <section className={styles.section}>
        <div className={`${styles.container} ${styles.narrow}`}>
          <h1 className={styles.checkoutTitle}>Activation opens soon.</h1>
          <p>
            {employer} staff will be able to activate their prescription benefit here shortly. Questions? Call
            Member Services at <a href={tel(RX_BRAND.memberServicesPhone)}>{RX_BRAND.memberServicesPhone}</a>.
          </p>
          <Link href={rxHref("home")} className={styles.textLink}>
            Back to your {employer} prescription benefit
          </Link>
        </div>
      </section>
    );
  }

  if (done) {
    return (
      <section className={styles.checkoutSection}>
        <div className={`${styles.container} ${styles.narrow}`}>
          <p className={styles.eyebrow}>
            <BadgeCheck size={18} aria-hidden /> Activated
          </p>
          <h1 className={styles.checkoutTitle}>You&apos;re all set{matched?.firstName ? `, ${matched.firstName}` : ""}.</h1>
          <p className={styles.checkoutLead}>
            Your {employer} prescription benefit is active, and your confirmation will be included in our next
            update to {employer}. Your pharmacy card is in your member account.
          </p>
          <KeepCoverageCard context="activation" />
          <div className={styles.heroActions}>
            <Link href={rxHref("dashboard")} className={styles.enroll}>
              Go to my member account <ArrowRight size={18} aria-hidden />
            </Link>
            <Link href={rxHref("medications")} className={styles.ghost}>
              Check my medications
            </Link>
          </div>
          <p className={styles.fine}>Member ID {done.memberId}</p>
        </div>
      </section>
    );
  }

  const accountReady = Boolean(isSignedIn && isAuthenticated);
  const email = user?.primaryEmailAddress?.emailAddress ?? "";

  return (
    <section className={styles.checkoutSection}>
      <div className={`${styles.container} ${styles.checkoutLayout}`}>
        <div>
          <p className={styles.eyebrow}>{employer} staff</p>
          <h1 className={styles.checkoutTitle}>Activate your prescription benefit.</h1>
          <p className={styles.checkoutLead}>
            Use the employee ID your HR department gave you. Your benefit is <strong>{monthly}/mo through payroll
            deduction</strong>, so there&apos;s nothing to pay here.
          </p>
          <p className={styles.fine}>
            Not on {employer} payroll deduction?{" "}
            <Link href={rxHref("checkout")} className={styles.textLink}>
              Enroll and pay by card instead
            </Link>
            .
          </p>

          <Step number={1} title={`Confirm you work at ${employer}`} done={!!matched || !!already}>
            {already ? (
              <div className={styles.signedIn}>
                <p>
                  Welcome back, <strong>{already}</strong>. Your benefit is already active.
                </p>
                <div className={styles.authActions}>
                  <Link href={rxHref("sign-in")} className={styles.button}>
                    Sign in to my account
                  </Link>
                  <button type="button" className={styles.textButton} onClick={startOver}>
                    Not you? Start over
                  </button>
                </div>
              </div>
            ) : matched ? (
              <div className={styles.signedIn}>
                <p>
                  <Check size={18} aria-hidden /> Thanks, <strong>{matched.firstName}</strong> — we found you on the{" "}
                  {employer} eligibility list.
                </p>
                <button type="button" className={styles.textButton} onClick={startOver} disabled={busy}>
                  Not you? Start over
                </button>
              </div>
            ) : (
              <form onSubmit={submitId} noValidate>
                <div className={styles.authField}>
                  <label htmlFor={`${ids}-id`} className={styles.notifyLabel}>
                    Employee ID
                  </label>
                  <input
                    id={`${ids}-id`}
                    className={styles.notifyInput}
                    autoComplete="off"
                    spellCheck={false}
                    required
                    value={employeeId}
                    onChange={(e) => setEmployeeId(e.target.value)}
                    aria-invalid={!!error || undefined}
                    aria-describedby={`${ids}-id-hint${error ? ` ${ids}-error` : ""}`}
                  />
                  <p id={`${ids}-id-hint`} className={styles.authHint}>
                    The ID {employer} HR assigned you for this benefit. Don&apos;t have it? Ask your HR department.
                  </p>
                </div>
                <div className={styles.authField}>
                  <label htmlFor={`${ids}-dob`} className={styles.notifyLabel}>
                    Date of birth
                  </label>
                  <input
                    id={`${ids}-dob`}
                    className={styles.notifyInput}
                    type="date"
                    autoComplete="bday"
                    required
                    max={new Date().toISOString().slice(0, 10)}
                    value={dob}
                    onChange={(e) => setDob(e.target.value)}
                    aria-invalid={!!error || undefined}
                    aria-describedby={error ? `${ids}-error` : undefined}
                  />
                </div>
                {error && (
                  <p id={`${ids}-error`} className={styles.notifyError} role="alert">
                    {error}
                  </p>
                )}
                <button
                  type="submit"
                  className={styles.enroll}
                  disabled={busy || status === undefined || !employeeId.trim() || !dob}
                >
                  {busy ? <Loader2 size={18} className={styles.spin} aria-hidden /> : <IdCard size={18} aria-hidden />}
                  {busy ? "Checking…" : "Find my benefit"}
                </button>
              </form>
            )}
          </Step>

          <Step number={2} title="Your login" done={accountReady}>
            {!matched ? (
              <p className={styles.fine}>After Step 1, create your login or sign in.</p>
            ) : !isLoaded ? (
              <p role="status">Loading account options…</p>
            ) : isSignedIn ? (
              <div className={styles.signedIn}>
                <p>
                  Signed in as <strong>{user?.fullName || email}</strong>
                </p>
                <SignOutButton redirectUrl={rxHref("activate")}>
                  <button type="button" className={styles.textButton} disabled={busy}>
                    Use a different login
                  </button>
                </SignOutButton>
              </div>
            ) : (
              <div className="health-landing">
                <p>Create a login with your personal email, or sign in if you already have one. You&apos;ll stay on this page.</p>
                <InlineAuth />
              </div>
            )}
          </Step>

          <Step number={3} title="Activate" done={false}>
            {!matched || !accountReady ? (
              <p className={styles.fine}>Finish Steps 1 and 2 to activate.</p>
            ) : (
              <>
                <label className={styles.termsCheck}>
                  <input
                    type="checkbox"
                    checked={understood}
                    disabled={busy}
                    onChange={(e) => setUnderstood(e.target.checked)}
                  />
                  <span>
                    I understand AssureVantage Rx is a prescription savings membership, <strong>not insurance</strong>,
                    paid at {monthly}/mo through my {employer} payroll deduction, and I confirm I&apos;m the employee
                    named above.
                  </span>
                </label>
                {error && (
                  <p role="alert" className={styles.checkoutError}>
                    {error}
                  </p>
                )}
                <button type="button" className={styles.enroll} onClick={confirm} disabled={busy || !understood}>
                  {busy ? "Activating…" : "Activate my benefit"}
                  {!busy && <ArrowRight size={18} aria-hidden />}
                </button>
              </>
            )}
          </Step>
        </div>

        <aside className={styles.checkoutSummary} aria-label="Your benefit">
          <h2>Your {employer} benefit</h2>
          <div className={styles.summaryLine}>
            <span>AssureVantage Rx — Member + household</span>
            <strong>
              {monthly}
              <small>/mo payroll</small>
            </strong>
          </div>
          <ul className={styles.checkList}>
            {RX_INCLUSIONS.slice(0, 4).map((line) => (
              <li key={line}>
                <Check size={18} aria-hidden />
                {line}
              </li>
            ))}
          </ul>
          <ul className={styles.summaryChecklist}>
            <li data-done={matched || already ? true : undefined}>Employee ID confirmed</li>
            <li data-done={accountReady || undefined}>Login ready</li>
            <li data-done={undefined}>Benefit activated</li>
          </ul>
          <p className={styles.secureNote}>
            <ShieldCheck size={16} aria-hidden /> Your employee ID and date of birth are checked against the list{" "}
            {employer} sent us, and never shown back.
          </p>
          <p className={styles.fine}>{RX_DISCLAIMER}</p>
        </aside>
      </div>
    </section>
  );
}
