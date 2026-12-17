"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useAuth, useSignIn } from "@clerk/nextjs";
import {
  ArrowLeft,
  ArrowRight,
  CreditCard,
  KeyRound,
  Loader2,
  Mail,
  Pill,
  ReceiptText,
  ShieldCheck,
  UserRoundSearch,
} from "lucide-react";
import { RX_BRAND } from "@/convex/lib/rxBrand";
import { rxAuthReturn } from "@/lib/rx/routes";
import { EnrollButton } from "./EnrollButton";
import { useRxSite } from "./useRxSite";
import styles from "./rx.module.css";

type CodeStrategy = "email_code" | "phone_code" | "totp" | "backup_code";

/** Where the wizard is. Each step is one question. */
type Step =
  | { kind: "email" }
  | { kind: "password" }
  | { kind: "code"; stage: "first" | "second"; strategy: CodeStrategy; sentTo?: string }
  | { kind: "reset" }
  | { kind: "missing" };

/** Second-factor methods this wizard can complete, in the order it prefers them. */
const SECOND_FACTORS: CodeStrategy[] = ["totp", "email_code", "phone_code", "backup_code"];

const tel = (phone: string) => `tel:${phone.replace(/\D/g, "")}`;

type ClerkError = { errors?: { code?: string; message?: string; longMessage?: string }[] };

/** Clerk's wording, rephrased where a member would not know what to do next. */
function friendlyError(err: unknown, fallback: string): string {
  const first = (err as ClerkError)?.errors?.[0];
  switch (first?.code) {
    case "form_password_incorrect":
      return "That password doesn't match. Try again, or email yourself a sign-in code instead.";
    case "form_code_incorrect":
      return "That code isn't right. Use the newest code we sent; older ones stop working.";
    case "verification_expired":
      return "That code has expired. Send a new one and try again.";
    case "too_many_requests":
    case "user_locked":
      return first.longMessage || "Too many attempts. Wait a few minutes, then try again.";
    case "form_password_pwned":
    case "form_password_length_too_short":
    case "form_password_validation_failed":
      return first.longMessage || "Choose a longer password that you don't use elsewhere.";
    default:
      return first?.longMessage || first?.message || fallback;
  }
}

const STEP_LABELS = ["Find your account", "Confirm it's you", "Your account"] as const;

function Progress({ current }: { current: 0 | 1 | 2 }) {
  return (
    <ol className={styles.wizardSteps} aria-label="Sign-in steps">
      {STEP_LABELS.map((label, i) => (
        <li key={label} data-state={i < current ? "done" : i === current ? "current" : undefined}>
          <span aria-hidden>{i + 1}</span>
          {label}
          {i === current && <span className="sr-only"> (current step)</span>}
        </li>
      ))}
    </ol>
  );
}

function Field({
  id,
  label,
  hint,
  children,
}: {
  id: string;
  label: string;
  hint?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className={styles.authField}>
      <label htmlFor={id} className={styles.notifyLabel}>
        {label}
      </label>
      {children}
      {hint && <p className={styles.authHint}>{hint}</p>}
    </div>
  );
}

/**
 * /MMARX/sign-in, /AllStaff/sign-in — the AssureVantage Rx member sign-in, one question at a
 * time: email first, then whichever check the account needs (password, an
 * emailed code, or a second factor), then the Rx dashboard. "Forgot password"
 * and first-time password setup stay inside the wizard.
 */
export function RxSignIn() {
  const router = useRouter();
  const params = useSearchParams();
  const { site, href } = useRxSite();
  const redirectTo = rxAuthReturn(params.get("redirect_url"), site.key);
  const { isLoaded, signIn, setActive } = useSignIn();
  const { isSignedIn } = useAuth();
  const ids = useId();
  const heading = useRef<HTMLHeadingElement>(null);

  const [step, setStep] = useState<Step>({ kind: "email" });
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [emailCodeId, setEmailCodeId] = useState<string | null>(null);
  const [slow, setSlow] = useState(false);
  const [notice, setNotice] = useState("");

  // Someone already signed in goes straight to where they were headed.
  useEffect(() => {
    if (isSignedIn) router.replace(redirectTo);
  }, [isSignedIn, redirectTo, router]);

  useEffect(() => {
    if (isLoaded) return;
    const t = setTimeout(() => setSlow(true), 8000);
    return () => clearTimeout(t);
  }, [isLoaded]);

  // Each new step moves focus to its question so keyboard and screen-reader users follow along.
  const go = (next: Step) => {
    setStep(next);
    setError("");
    setCode("");
    requestAnimationFrame(() => heading.current?.focus());
  };

  async function run(task: () => Promise<void>, fallback: string) {
    if (!isLoaded || !signIn || busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await task();
    } catch (err) {
      setError(friendlyError(err, fallback));
    } finally {
      setBusy(false);
    }
  }

  type Attempt = Awaited<ReturnType<NonNullable<typeof signIn>["attemptFirstFactor"]>>;

  /** Finish, or ask for the second factor the account requires. */
  async function settle(result: Attempt) {
    if (result.status === "complete") {
      await setActive!({ session: result.createdSessionId });
      router.push(redirectTo);
      return;
    }
    if (result.status === "needs_second_factor") {
      const offered = (result.supportedSecondFactors ?? []).map((f) => f.strategy);
      const strategy = SECOND_FACTORS.find((s) => offered.includes(s));
      if (!strategy) {
        setError(
          `Your account uses a security check this page can't complete yet. Call Member Services at ${RX_BRAND.memberServicesPhone} and we'll help you in.`,
        );
        return;
      }
      if (strategy === "email_code" || strategy === "phone_code") {
        await signIn!.prepareSecondFactor({ strategy });
      }
      go({ kind: "code", stage: "second", strategy });
      return;
    }
    setError("We couldn't finish signing you in. Please try again.");
  }

  const submitEmail = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      try {
        const attempt = await signIn!.create({ identifier: email.trim() });
        const factors = attempt.supportedFirstFactors ?? [];
        const emailCode = factors.find((f) => f.strategy === "email_code");
        const emailAddressId = emailCode && "emailAddressId" in emailCode ? emailCode.emailAddressId : null;
        setEmailCodeId(emailAddressId);
        if (factors.some((f) => f.strategy === "password")) {
          go({ kind: "password" });
        } else if (emailAddressId) {
          await signIn!.prepareFirstFactor({ strategy: "email_code", emailAddressId });
          go({ kind: "code", stage: "first", strategy: "email_code", sentTo: email.trim() });
        } else {
          // No password and no email code: setting a password is the way in.
          await signIn!.create({ strategy: "reset_password_email_code", identifier: email.trim() });
          go({ kind: "reset" });
        }
      } catch (err) {
        if ((err as ClerkError)?.errors?.[0]?.code === "form_identifier_not_found") {
          go({ kind: "missing" });
          return;
        }
        throw err;
      }
    }, "We couldn't look up that email. Check it and try again.");
  };

  const submitPassword = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      await settle(await signIn!.attemptFirstFactor({ strategy: "password", password }));
    }, "That password didn't work. Please try again.");
  };

  const sendEmailCode = () =>
    run(async () => {
      if (!emailCodeId) throw new Error();
      await signIn!.prepareFirstFactor({ strategy: "email_code", emailAddressId: emailCodeId });
      go({ kind: "code", stage: "first", strategy: "email_code", sentTo: email.trim() });
    }, "We couldn't send a code. Use your password, or try again in a minute.");

  const startReset = () =>
    run(async () => {
      await signIn!.create({ strategy: "reset_password_email_code", identifier: email.trim() });
      go({ kind: "reset" });
    }, "We couldn't send a reset code. Try again in a minute.");

  const submitCode = (e: FormEvent) => {
    e.preventDefault();
    if (step.kind !== "code") return;
    void run(async () => {
      const result =
        step.stage === "second"
          ? await signIn!.attemptSecondFactor({ strategy: step.strategy as "totp", code: code.trim() })
          : await signIn!.attemptFirstFactor({ strategy: step.strategy as "email_code", code: code.trim() });
      await settle(result);
    }, "That code didn't work. Please try again.");
  };

  const resendCode = () => {
    if (step.kind !== "code") return;
    void run(async () => {
      if (step.stage === "first" && emailCodeId) {
        await signIn!.prepareFirstFactor({ strategy: "email_code", emailAddressId: emailCodeId });
      } else if (step.strategy === "email_code" || step.strategy === "phone_code") {
        await signIn!.prepareSecondFactor({ strategy: step.strategy });
      }
      setNotice("A new code is on its way.");
    }, "We couldn't send a new code. Try again in a minute.");
  };

  const submitReset = (e: FormEvent) => {
    e.preventDefault();
    if (newPassword.length < 8) {
      setError("Use at least 8 characters for your new password.");
      return;
    }
    void run(async () => {
      await settle(
        await signIn!.attemptFirstFactor({
          strategy: "reset_password_email_code",
          code: code.trim(),
          password: newPassword,
        }),
      );
    }, "We couldn't set your password. Check the code and try again.");
  };

  const google = () =>
    run(async () => {
      await signIn!.authenticateWithRedirect({
        strategy: "oauth_google",
        redirectUrl: href("sso-callback"),
        redirectUrlComplete: redirectTo,
      });
    }, "Google sign-in didn't start. Please try again.");

  const restart = () => {
    setPassword("");
    setNewPassword("");
    go({ kind: "email" });
  };

  const progress: 0 | 1 = step.kind === "email" || step.kind === "missing" ? 0 : 1;
  const codeLabel =
    step.kind === "code"
      ? step.strategy === "totp"
        ? "6-digit code from your authenticator app"
        : step.strategy === "backup_code"
          ? "One of your backup codes"
          : step.strategy === "phone_code"
            ? "6-digit code we texted you"
            : "6-digit code we emailed you"
      : "";

  const spinner = <Loader2 size={18} className={styles.spin} aria-hidden />;
  const back = (
    <button type="button" className={styles.textButton} onClick={restart} disabled={busy}>
      <ArrowLeft size={16} aria-hidden /> Use a different email
    </button>
  );

  return (
    <section className={styles.authSection}>
      <div className={`${styles.container} ${styles.authLayout}`}>
        <div className={styles.authCard}>
          <Progress current={progress} />

          {step.kind === "email" && (
            <form onSubmit={submitEmail} noValidate>
              <h1 ref={heading} tabIndex={-1} className={styles.authTitle}>
                Sign in to AssureVantage Rx
              </h1>
              <p className={styles.authLead}>Enter the email you used when you enrolled.</p>
              <Field id={`${ids}-email`} label="Email address">
                <input
                  id={`${ids}-email`}
                  className={styles.notifyInput}
                  type="email"
                  autoComplete="username"
                  inputMode="email"
                  required
                  autoFocus
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  aria-invalid={!!error || undefined}
                  aria-describedby={error ? `${ids}-error` : undefined}
                />
              </Field>
              {error && (
                <p id={`${ids}-error`} className={styles.notifyError} role="alert">
                  {error}
                </p>
              )}
              <button
                type="submit"
                className={styles.enroll}
                disabled={busy || !isLoaded || !/\S+@\S+\.\S+/.test(email.trim())}
              >
                {busy ? spinner : null} Continue <ArrowRight size={18} aria-hidden />
              </button>
              <div className={styles.authDivider}>
                <span>or</span>
              </div>
              <button type="button" className={styles.authGoogle} onClick={google} disabled={busy || !isLoaded}>
                <GoogleMark /> Continue with Google
              </button>
              {slow && !isLoaded && (
                <p className={styles.notice} role="status">
                  Sign-in is taking longer than usual to load. Refresh the page, or call Member Services at{" "}
                  {RX_BRAND.memberServicesPhone}.
                </p>
              )}
            </form>
          )}

          {step.kind === "password" && (
            <form onSubmit={submitPassword}>
              <h1 ref={heading} tabIndex={-1} className={styles.authTitle}>
                Enter your password
              </h1>
              <p className={styles.authLead}>
                Signing in as <strong>{email.trim()}</strong>
              </p>
              {/* Lets password managers pair the saved password with this email. */}
              <input type="email" autoComplete="username" value={email} readOnly hidden />
              <Field id={`${ids}-password`} label="Password">
                <input
                  id={`${ids}-password`}
                  className={styles.notifyInput}
                  type="password"
                  autoComplete="current-password"
                  required
                  autoFocus
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  aria-invalid={!!error || undefined}
                />
              </Field>
              {error && (
                <p className={styles.notifyError} role="alert">
                  {error}
                </p>
              )}
              <button type="submit" className={styles.enroll} disabled={busy || !password}>
                {busy ? spinner : null} Sign in <ArrowRight size={18} aria-hidden />
              </button>
              <div className={styles.authAlternatives}>
                {emailCodeId && (
                  <button type="button" className={styles.textButton} onClick={() => void sendEmailCode()} disabled={busy}>
                    <Mail size={16} aria-hidden /> Email me a sign-in code instead
                  </button>
                )}
                <button type="button" className={styles.textButton} onClick={() => void startReset()} disabled={busy}>
                  <KeyRound size={16} aria-hidden /> Forgot your password, or first time here?
                </button>
                {back}
              </div>
            </form>
          )}

          {step.kind === "code" && (
            <form onSubmit={submitCode}>
              <h1 ref={heading} tabIndex={-1} className={styles.authTitle}>
                {step.stage === "second" ? "One more security check" : "Check your email"}
              </h1>
              <p className={styles.authLead}>
                {step.strategy === "email_code"
                  ? <>We sent a 6-digit code to <strong>{step.sentTo ?? "your email"}</strong>. It can take a minute to arrive; check spam too.</>
                  : step.strategy === "phone_code"
                    ? "We texted a 6-digit code to the phone number on your account."
                    : step.strategy === "totp"
                      ? "Open your authenticator app and enter the current code for AssureVantage."
                      : "Enter one of the backup codes you saved when you set up two-step verification."}
              </p>
              <Field id={`${ids}-code`} label={codeLabel}>
                <input
                  id={`${ids}-code`}
                  className={`${styles.notifyInput} ${step.strategy === "backup_code" ? "" : styles.codeInput}`}
                  inputMode={step.strategy === "backup_code" ? "text" : "numeric"}
                  autoComplete="one-time-code"
                  maxLength={step.strategy === "backup_code" ? 32 : 6}
                  required
                  autoFocus
                  value={code}
                  onChange={(e) =>
                    setCode(step.strategy === "backup_code" ? e.target.value : e.target.value.replace(/\D/g, ""))
                  }
                  aria-invalid={!!error || undefined}
                />
              </Field>
              {error && (
                <p className={styles.notifyError} role="alert">
                  {error}
                </p>
              )}
              {notice && (
                <p className={styles.authNotice} role="status">
                  {notice}
                </p>
              )}
              <button
                type="submit"
                className={styles.enroll}
                disabled={busy || (step.strategy === "backup_code" ? code.trim().length < 6 : code.length < 6)}
              >
                {busy ? spinner : null} Confirm <ArrowRight size={18} aria-hidden />
              </button>
              <div className={styles.authAlternatives}>
                {(step.strategy === "email_code" || step.strategy === "phone_code") && (
                  <button type="button" className={styles.textButton} onClick={resendCode} disabled={busy}>
                    <Mail size={16} aria-hidden /> Send a new code
                  </button>
                )}
                {back}
              </div>
            </form>
          )}

          {step.kind === "reset" && (
            <form onSubmit={submitReset}>
              <h1 ref={heading} tabIndex={-1} className={styles.authTitle}>
                Set your password
              </h1>
              <p className={styles.authLead}>
                We emailed a 6-digit code to <strong>{email.trim()}</strong>. Enter it with the password you&apos;d
                like to use from now on.
              </p>
              <Field id={`${ids}-reset-code`} label="6-digit code from your email">
                <input
                  id={`${ids}-reset-code`}
                  className={`${styles.notifyInput} ${styles.codeInput}`}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  required
                  autoFocus
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
                />
              </Field>
              <input type="email" autoComplete="username" value={email} readOnly hidden />
              <Field id={`${ids}-new-password`} label="New password" hint="At least 8 characters.">
                <input
                  id={`${ids}-new-password`}
                  className={styles.notifyInput}
                  type="password"
                  autoComplete="new-password"
                  required
                  minLength={8}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                />
              </Field>
              {error && (
                <p className={styles.notifyError} role="alert">
                  {error}
                </p>
              )}
              <button type="submit" className={styles.enroll} disabled={busy || code.length < 6 || !newPassword}>
                {busy ? spinner : null} Save password and sign in <ArrowRight size={18} aria-hidden />
              </button>
              <div className={styles.authAlternatives}>{back}</div>
            </form>
          )}

          {step.kind === "missing" && (
            <div>
              <span className={styles.notifyIcon}>
                <UserRoundSearch size={24} aria-hidden />
              </span>
              <h1 ref={heading} tabIndex={-1} className={styles.authTitle}>
                We couldn&apos;t find that account
              </h1>
              <p className={styles.authLead}>
                No AssureVantage Rx account uses <strong>{email.trim()}</strong>. Try the email address your welcome
                email was sent to.
              </p>
              <div className={styles.authActions}>
                <button type="button" className={styles.button} onClick={restart}>
                  <ArrowLeft size={18} aria-hidden /> Try another email
                </button>
                <EnrollButton label="Enroll your household" />
              </div>
              <p className={styles.authHint}>
                Enrolled but can&apos;t get in? Call Member Services at{" "}
                <a href={tel(RX_BRAND.memberServicesPhone)}>{RX_BRAND.memberServicesPhone}</a>,{" "}
                {RX_BRAND.memberServicesHours}.
              </p>
            </div>
          )}
        </div>

        <aside className={styles.authAside} aria-label="In your account">
          <h2>In your member account</h2>
          <ul>
            <li>
              <CreditCard size={20} aria-hidden />
              <span>
                <strong>Your pharmacy card</strong> Member number, BIN, PCN and Rx Group, ready to show or download.
              </span>
            </li>
            <li>
              <Pill size={20} aria-hidden />
              <span>
                <strong>Medication checker</strong> See what&apos;s $0 by brand or generic name, plus your saved list.
              </span>
            </li>
            <li>
              <ReceiptText size={20} aria-hidden />
              <span>
                <strong>Billing</strong> Your next payment, receipts and card on file.
              </span>
            </li>
          </ul>
          <p className={styles.authSecure}>
            <ShieldCheck size={16} aria-hidden /> Secure sign-in on assurevantage.com
          </p>
          <p className={styles.authHelp}>
            Not a member yet?{" "}
            <Link href={href("home", "pricing")}>See what&apos;s included</Link>
            {site.activation && (
              <>
                <br />
                On {site.activation.employer} payroll deduction?{" "}
                <Link href={href("activate")}>Activate with your employee ID</Link>
              </>
            )}
          </p>
        </aside>
      </div>
    </section>
  );
}

function GoogleMark() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden>
      <path
        fill="#4285F4"
        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
      />
      <path
        fill="#34A853"
        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
      />
      <path
        fill="#FBBC05"
        d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l3.66-2.84z"
      />
      <path
        fill="#EA4335"
        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
      />
    </svg>
  );
}
