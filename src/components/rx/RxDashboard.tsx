"use client";

import Image from "next/image";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { useClerk, useUser } from "@clerk/nextjs";
import {
  AlertTriangle,
  ArrowRight,
  BadgeCheck,
  CalendarClock,
  CreditCard,
  Download,
  ExternalLink,
  FileText,
  LayoutGrid,
  ListChecks,
  LogOut,
  Pill,
  ReceiptText,
  Scale,
  Store,
  Truck,
} from "lucide-react";
import { RX_BRAND } from "@/convex/lib/rxBrand";
import { ESSENTIALS_RX_BIN, ESSENTIALS_RX_GROUP, ESSENTIALS_RX_PCN } from "@/convex/lib/constants";
import { assureProductName } from "@/lib/assure-content";
import { formatPrice } from "@/lib/health-plans/types";
import { FORMULARY } from "@/lib/rx/formulary";
import { GLP1_MEDICATIONS, lowestPrice } from "@/lib/rx/glp1";
import { rxDashboardView, type RxMembership } from "@/lib/rx/dashboard";
import { readMyList } from "@/lib/rx/myList";
import { rxSignInHref } from "@/lib/rx/site";
import { EnrollButton, useRxProduct } from "./EnrollButton";
import { KeepCoverageCard } from "./KeepCoverageCard";
import { HeroSearch } from "./HeroSearch";
import { WhoToCall } from "./WhoToCall";
import { useRxSite } from "./useRxSite";
import styles from "./rx.module.css";

/** The AssureVantage portal for members who also hold other memberships. */
const PORTAL_HREF = "/assurevantage/dashboard";
const tel = (phone: string) => `tel:${phone.replace(/\D/g, "")}`;

function useMembership() {
  const { isLoaded, isSignedIn, user } = useUser();
  const [data, setData] = useState<RxMembership | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!isLoaded || !isSignedIn) return;
    let live = true;
    fetch("/api/member/benefits", { cache: "no-store" })
      .then(async (response) => {
        const json = await response.json();
        if (!response.ok) throw new Error(json.error || "We couldn't load your membership.");
        if (live) setData(json);
      })
      .catch((e: unknown) => {
        if (live) setError(e instanceof Error ? e.message : "We couldn't load your membership.");
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [isLoaded, isSignedIn, user?.id, attempt]);

  const retry = useCallback(() => {
    setError("");
    setLoading(true);
    setAttempt((n) => n + 1);
  }, []);
  if (isLoaded && !isSignedIn)
    return { data: null, error: "Your session has ended. Sign in again to see your membership.", loading: false, retry };
  return { data, error, loading: loading || !isLoaded, retry };
}

const subscribe = () => () => {};
const today = () => new Date().setHours(0, 0, 0, 0);

function MemberCard({ data }: { data: RxMembership }) {
  const profile = data.profile;
  const number = profile?.rxMemberNumber || null;
  return (
    <div className={styles.memberCardReal} aria-label="Your AssureVantage Rx member card">
      <div className={styles.cardVisualTop}>
        <span className={styles.cardVisualBrand}>
          AssureVantage<b>Rx</b>
        </span>
        <Image src={RX_BRAND.logoWhite} alt="RxValet" width={86} height={23} />
      </div>
      <p className={styles.cardVisualLabel}>Member</p>
      <p className={styles.cardVisualName}>{profile?.memberName ?? "Your household"}</p>
      <dl className={styles.memberCardGrid}>
        <div>
          <dt>Member number</dt>
          <dd>{number ?? "Being assigned"}</dd>
        </div>
        <div>
          <dt>Rx BIN</dt>
          <dd>{ESSENTIALS_RX_BIN}</dd>
        </div>
        <div>
          <dt>Rx PCN</dt>
          <dd>{ESSENTIALS_RX_PCN}</dd>
        </div>
        <div>
          <dt>Rx Group</dt>
          <dd>{ESSENTIALS_RX_GROUP}</dd>
        </div>
      </dl>
      <p className={styles.cardVisualFoot}>
        Member + household · Effective {profile?.effectiveDate ?? "—"} · Not insurance
      </p>
    </div>
  );
}

function Documents({ productId }: { productId?: string }) {
  const docs = [
    { type: "card", label: "Member card", icon: CreditCard },
    { type: "packet", label: "Welcome packet", icon: FileText },
    { type: "agreement", label: "Signed agreement", icon: ReceiptText },
  ];
  return (
    <ul className={styles.docList}>
      {docs.map(({ type, label, icon: Icon }) => (
        <li key={type}>
          <a
            href={`/api/documents?type=${type}${productId ? `&productId=${encodeURIComponent(productId)}` : ""}`}
            target="_blank"
            rel="noopener noreferrer"
          >
            <Icon size={18} aria-hidden /> {label}
            <Download size={16} aria-hidden className={styles.docListEnd} />
            <span className="sr-only"> (PDF, opens in a new tab)</span>
          </a>
        </li>
      ))}
    </ul>
  );
}

function SavedMedications() {
  // The saved list lives in this browser; read it after hydration.
  const ids = useSyncExternalStore(subscribe, readMyListKey, () => "");
  const { href } = useRxSite();
  const saved = ids ? ids.split(",").map(Number) : [];
  return (
    <article className={styles.dashCard}>
      <h2 className={styles.dashCardTitle}>
        <ListChecks size={20} aria-hidden /> My saved medications
      </h2>
      {saved.length ? (
        <>
          <ul className={styles.savedList}>
            {saved.slice(0, 6).map((id) => (
              <li key={id}>
                <BadgeCheck size={16} aria-hidden /> {FORMULARY[id].name}
                <span>$0</span>
              </li>
            ))}
          </ul>
          {saved.length > 6 && <p className={styles.authHint}>and {saved.length - 6} more</p>}
          <Link href={href("medications", "my-list")} className={styles.textLink}>
            Open, print or share my list →
          </Link>
        </>
      ) : (
        <>
          <p className={styles.dashMuted}>
            Save the medications your household takes and print the list for your doctor or pharmacist.
          </p>
          <Link href={href("medications")} className={styles.textLink}>
            Browse the $0 list →
          </Link>
        </>
      )}
    </article>
  );
}

// useSyncExternalStore needs a stable primitive snapshot.
function readMyListKey() {
  return readMyList().join(",");
}

function Billing({ data, rxProductName }: { data: RxMembership; rxProductName: string }) {
  const { site } = useRxSite();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function openBilling() {
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/stripe/billing-portal", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ returnTo: "rx", rxSite: site.key }),
      });
      const result = await res.json();
      if (!res.ok || !result.url) throw new Error(result.error || "We couldn't open billing.");
      window.location.assign(result.url);
    } catch {
      setError(
        `We couldn't open billing just now. Try again, or call Member Services at ${RX_BRAND.memberServicesPhone}.`,
      );
      setBusy(false);
    }
  }
  return (
    <article className={styles.dashCard} id="billing">
      <h2 className={styles.dashCardTitle}>
        <ReceiptText size={20} aria-hidden /> Membership & billing
      </h2>
      <dl className={styles.billingFacts}>
        <div>
          <dt>Plan</dt>
          <dd>{rxProductName}</dd>
        </div>
        {data.upcomingChargeAmount !== null && (
          <div>
            <dt>Monthly charge</dt>
            <dd>{formatPrice(data.upcomingChargeAmount)}</dd>
          </div>
        )}
        {data.nextRenewalDate && (
          <div>
            <dt>{data.bundle?.status === "cancel_at_period_end" ? "Membership ends" : "Next payment"}</dt>
            <dd>{new Date(data.nextRenewalDate).toLocaleDateString("en-US", { dateStyle: "medium" })}</dd>
          </div>
        )}
      </dl>
      <button type="button" className={styles.button} onClick={openBilling} disabled={busy || !data.bundle}>
        {busy ? "Opening billing…" : "Update card or view receipts"}
      </button>
      {error && (
        <p className={styles.notifyError} role="alert">
          {error}
        </p>
      )}
      <p className={styles.dashFine}>
        To cancel, contact Member Services at <a href={tel(RX_BRAND.memberServicesPhone)}>{RX_BRAND.memberServicesPhone}</a>{" "}
        or <a href={`mailto:${RX_BRAND.memberServicesEmail}`}>{RX_BRAND.memberServicesEmail}</a> at least 30 days before
        your next payment.
      </p>
    </article>
  );
}

function OtherMemberships({ others }: { others: RxMembership["products"] }) {
  return (
    <article className={`${styles.dashCard} ${styles.dashCardWide}`}>
      <h2 className={styles.dashCardTitle}>
        <LayoutGrid size={20} aria-hidden /> Also on your account
      </h2>
      <p className={styles.dashMuted}>
        You have other AssureVantage memberships. Their cards, documents and billing are in your AssureVantage member
        portal, with the same sign-in.
      </p>
      <ul className={styles.otherList}>
        {others.map((p) => (
          <li key={p.id}>
            <BadgeCheck size={17} aria-hidden /> {assureProductName(p.name)}
          </li>
        ))}
      </ul>
      <a href={PORTAL_HREF} className={styles.button}>
        Open my AssureVantage portal <ArrowRight size={18} aria-hidden />
      </a>
    </article>
  );
}

const GETTING_STARTED = [
  {
    icon: Store,
    title: "Show your card at the pharmacy",
    body: "Any of 70,000+ participating pharmacies. One card covers everyone in your household.",
  },
  {
    icon: ExternalLink,
    title: "Register with RxValet",
    body: `At myrxvalet.com, with your member number and Rx Group ${ESSENTIALS_RX_GROUP}, to manage refills and find pharmacies.`,
    href: RX_BRAND.careUrl,
  },
  {
    icon: Truck,
    title: "Move routine refills to mail order",
    body: "After your first retail fill, RxValet contacts you to transfer ongoing medications to home delivery.",
  },
  {
    icon: Scale,
    title: "Ask about GLP-1 and high-cost medications",
    body: `GLP-1 member prices start at ${"$" + lowestPrice(GLP1_MEDICATIONS)}/mo plus your membership. Medications over $200 may qualify for Prescription Assistance.`,
    page: "glp-1" as const,
  },
];

/** /MMARX/dashboard, /AllStaff/dashboard: the Rx member's home, shaped by what else is on the account. */
export function RxDashboard() {
  const { user } = useUser();
  const clerk = useClerk();
  const membership = useMembership();
  const { site } = useRxSite();
  return (
    <RxDashboardBody
      {...membership}
      firstName={user?.firstName ?? null}
      email={user?.primaryEmailAddress?.emailAddress ?? null}
      onSignOut={() => void clerk.signOut({ redirectUrl: rxSignInHref(site.key) })}
      keepCoverage={<KeepCoverageCard context="dashboard" />}
    />
  );
}

/** The dashboard for a loaded (or loading) membership, without Clerk or the network. */
export function RxDashboardBody({
  data,
  error,
  loading,
  retry,
  firstName,
  email,
  onSignOut: signOut,
  keepCoverage,
}: {
  data: RxMembership | null;
  error: string;
  loading: boolean;
  retry: () => void;
  firstName: string | null;
  email: string | null;
  onSignOut: () => void;
  /** Payroll members: save a card to keep coverage (KeepCoverageCard), shown until they do. */
  keepCoverage?: ReactNode;
}) {
  const { href: siteHref } = useRxSite();
  const { monthly } = useRxProduct();
  const view = useMemo(() => (data ? rxDashboardView(data) : null), [data]);
  const checkedAt = useSyncExternalStore(subscribe, today, () => 0);
  const effective = data?.profile?.effectiveDate ? new Date(data.profile.effectiveDate).getTime() : NaN;
  const startsLater = checkedAt > 0 && Number.isFinite(effective) && effective > checkedAt;

  return (
    <>
      <section className={styles.dashHero}>
        <div className={`${styles.container} ${styles.dashHeroInner}`}>
          <div>
            <p className={styles.eyebrowLight}>My account</p>
            <h1 className={styles.pageTitle}>Welcome{firstName ? `, ${firstName}` : ""}.</h1>
            {view?.kind === "member" && (
              <p className={styles.dashStatus}>
                {view.pastDue ? (
                  <span data-tone="warn">
                    <AlertTriangle size={16} aria-hidden /> Payment needs attention
                  </span>
                ) : startsLater ? (
                  <span data-tone="info">
                    <CalendarClock size={16} aria-hidden /> Coverage starts {data?.profile?.effectiveDate}
                  </span>
                ) : view.ending ? (
                  <span data-tone="info">
                    <CalendarClock size={16} aria-hidden /> Membership ending
                  </span>
                ) : (
                  <span data-tone="ok">
                    <BadgeCheck size={16} aria-hidden /> Active · covers your household
                  </span>
                )}
                {view.viaEssentials && <span data-tone="info">Included with your Essentials membership</span>}
              </p>
            )}
          </div>
          <button type="button" className={styles.ghost} onClick={signOut}>
            <LogOut size={17} aria-hidden /> Sign out
          </button>
        </div>
      </section>

      <section className={styles.dashSection}>
        <div className={styles.container}>
          {loading ? (
            <p role="status" className={styles.dashLoading}>
              Loading your membership…
            </p>
          ) : error || !data || !view ? (
            <div className={styles.dashEmpty} role="alert">
              <h2>We couldn&apos;t load your membership.</h2>
              <p>{error || "Please try again."}</p>
              <div className={styles.authActions}>
                <button type="button" className={styles.button} onClick={retry}>
                  Try again
                </button>
                <a href={tel(RX_BRAND.memberServicesPhone)} className={styles.textLink}>
                  Call Member Services {RX_BRAND.memberServicesPhone}
                </a>
              </div>
            </div>
          ) : view.kind === "none" ? (
            <div className={styles.dashEmpty}>
              <h2>We don&apos;t see a membership on this account yet.</h2>
              <p>
                You&apos;re signed in as <strong>{email}</strong>. If you just enrolled, give it a minute and refresh.
                If you enrolled with a different email, sign out and use that one.
              </p>
              <div className={styles.authActions}>
                <EnrollButton label="Enroll your household" />
                <button type="button" className={styles.textButton} onClick={signOut}>
                  <LogOut size={16} aria-hidden /> Sign out and try another email
                </button>
              </div>
            </div>
          ) : view.kind === "other" ? (
            <div className={styles.dashEmpty}>
              <h2>AssureVantage Rx isn&apos;t on this account.</h2>
              <p>
                Your other AssureVantage memberships are in your member portal. You can add AssureVantage Rx for your
                household for {monthly} a month.
              </p>
              <div className={styles.authActions}>
                <a href={PORTAL_HREF} className={styles.button}>
                  Open my AssureVantage portal <ArrowRight size={18} aria-hidden />
                </a>
                <EnrollButton label="Add AssureVantage Rx" />
              </div>
            </div>
          ) : (
            <>
              {view.pastDue && view.showBilling && (
                <p className={styles.dashAlert} role="alert">
                  <AlertTriangle size={18} aria-hidden />
                  <span>
                    Your last payment didn&apos;t go through. <a href="#billing">Update your card</a> to keep your
                    pharmacy savings working.
                  </span>
                </p>
              )}
              {keepCoverage}
              <div className={styles.dashTop}>
                <article className={styles.dashCard}>
                  <h2 className={styles.dashCardTitle}>
                    <CreditCard size={20} aria-hidden /> Your pharmacy card
                  </h2>
                  <MemberCard data={data} />
                  <p className={styles.dashFine}>
                    Show this at the pharmacy counter, or download the card to print or save to your phone.
                  </p>
                  <Documents productId={view.rxProduct?.id} />
                </article>
                <article className={styles.dashCard}>
                  <h2 className={styles.dashCardTitle}>
                    <Pill size={20} aria-hidden /> Your medications
                  </h2>
                  <p className={styles.dashMuted}>Search by brand or generic name to see if it&apos;s $0.</p>
                  <HeroSearch inline />
                </article>
              </div>

              <h2 className={styles.dashHeading}>Getting the most from your membership</h2>
              <ol className={styles.dashSteps}>
                {GETTING_STARTED.map(({ icon: Icon, title, body, href, page }) => (
                  <li key={title}>
                    <Icon size={22} aria-hidden />
                    <div>
                      <strong>{title}</strong>
                      <p>{body}</p>
                      {href && (
                        <a href={href} target="_blank" rel="noopener noreferrer" className={styles.textLink}>
                          Go to myrxvalet.com ↗
                        </a>
                      )}
                      {page && (
                        <Link href={siteHref(page)} className={styles.textLink}>
                          See GLP-1 prices →
                        </Link>
                      )}
                    </div>
                  </li>
                ))}
              </ol>

              <div className={styles.dashGrid}>
                <SavedMedications />
                {view.showBilling ? (
                  <Billing data={data} rxProductName={view.rxProduct ? assureProductName(view.rxProduct.name) : "AssureVantage Rx"} />
                ) : (
                  <article className={styles.dashCard}>
                    <h2 className={styles.dashCardTitle}>
                      <ReceiptText size={20} aria-hidden /> Membership & billing
                    </h2>
                    <p className={styles.dashMuted}>
                      {data.role === "dependent"
                        ? "Billing is managed by the primary member on your household's account."
                        : view.employerPaid
                          ? `Paid through payroll deduction${data.employerName ? ` at ${data.employerName}` : ""}. Questions about your deduction go to your HR department; questions about your benefit go to Member Services.`
                          : "Your pharmacy savings are part of your Essentials membership. Billing and changes are in your AssureVantage member portal."}
                    </p>
                    {data.role !== "dependent" && !view.employerPaid && (
                      <a href={PORTAL_HREF} className={styles.textLink}>
                        Open my AssureVantage portal →
                      </a>
                    )}
                  </article>
                )}
                {view.others.length > 0 && <OtherMemberships others={view.others} />}
              </div>

              <WhoToCall tone="light" />
            </>
          )}
        </div>
      </section>
    </>
  );
}
