"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useAuth } from "@clerk/nextjs";
import { CircleUserRound, LogIn, Menu, Phone, Search, X } from "lucide-react";
import { RX_BRAND, RX_FORMULARY_COUNT } from "@/convex/lib/rxBrand";
import { RX_DISCLAIMER } from "@/lib/rx/content";
import { rxHref } from "@/lib/rx/routes";
import { RX_COVERAGE_STARTS, RX_DASHBOARD_HREF, RX_SIGN_IN_HREF } from "@/lib/rx/site";
import { EnrollButton, useRxProduct } from "./EnrollButton";
import { NotifyProvider } from "./NotifyDialog";
import { WhoToCall } from "./WhoToCall";
import styles from "./rx.module.css";

const tel = (phone: string) => `tel:${phone.replace(/\D/g, "")}`;

export function Wordmark({ invert = false }: { invert?: boolean }) {
  return (
    <span className={styles.lockup}>
      <span className={styles.lockupAssure} data-invert={invert || undefined}>
        AssureVantage<span className={styles.lockupRx}>Rx</span>
      </span>
      <span className={styles.lockupDivider} aria-hidden />
      <span className={styles.lockupPowered}>
        <small>powered by</small>
        <Image
          src={invert ? RX_BRAND.logoWhite : RX_BRAND.logo}
          alt="RxValet"
          width={112}
          height={30}
          priority
        />
      </span>
    </span>
  );
}

/**
 * The sticky price bar shows once the hero has scrolled away, and steps aside
 * whenever the footer or a section marked `data-rx-hide-bar` (pricing,
 * closing call to action, legal disclosures) is on screen, so it never covers
 * the same call to action or the fine print.
 */
function useStickyBar(pathname: string) {
  const [pastHero, setPastHero] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [blocked, setBlocked] = useState(false);

  useEffect(() => {
    const onScroll = () => {
      setScrolled(window.scrollY > 12);
      setPastHero(window.scrollY > 640);
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return;
    const visible = new Set<Element>();
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) visible.add(entry.target);
        else visible.delete(entry.target);
      }
      setBlocked(visible.size > 0);
    });
    document
      .querySelectorAll("[data-rx-hide-bar]")
      .forEach((node) => observer.observe(node));
    return () => observer.disconnect();
  }, [pathname]);

  return { scrolled, showBar: pastHero && !blocked };
}

/**
 * The AssureVantage Rx site chrome (assurevantage.com/MMARX). A standalone
 * site: every link stays inside /MMARX except member sign-in, and nothing
 * points at the other AssureVantage memberships.
 */
export function RxFrame({
  children,
  checkout = false,
  account = false,
}: {
  children: ReactNode;
  checkout?: boolean;
  /** Sign-in and the member dashboard: no enroll buttons or sticky price bar. */
  account?: boolean;
}) {
  const pathname = usePathname();
  // The menu belongs to the page it was opened on, so navigating closes it.
  const [menuPath, setMenuPath] = useState<string | null>(null);
  const menuOpen = menuPath === pathname;
  const { scrolled, showBar } = useStickyBar(pathname);
  const { open: enrollmentOpen, monthly } = useRxProduct();
  const menuButton = useRef<HTMLButtonElement>(null);
  // Signed-in visitors see their account where everyone else sees "Sign in".
  const { isSignedIn } = useAuth();
  const accountLink = isSignedIn
    ? { href: RX_DASHBOARD_HREF, label: "My account", long: "My account" }
    : { href: RX_SIGN_IN_HREF, label: "Sign in", long: "Already a member? Sign in" };

  // Escape closes the menu and returns focus to its button.
  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setMenuPath(null);
      menuButton.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menuOpen]);

  const nav = [
    { href: rxHref("home", "how-it-works"), label: "How it works" },
    { href: rxHref("medications"), label: "$0 medications" },
    { href: rxHref("home", "programs"), label: "Programs" },
    { href: rxHref("glp-1"), label: "GLP-1" },
    { href: rxHref("home", "pricing"), label: "Pricing" },
    { href: rxHref("home", "faq"), label: "FAQ" },
  ];
  const showStickyBar = !checkout && !account && showBar;

  // The notify dialog renders inside .site so it inherits the site's tokens and type.
  return (
    <div className={styles.site}>
      <NotifyProvider>
        <a className={styles.skip} href="#rx-main">
          Skip to content
        </a>
        <header className={styles.header} data-scrolled={scrolled || undefined}>
          <div className={styles.headerInner}>
            <Link
              href={rxHref("home")}
              className={styles.brand}
              aria-label="AssureVantage Rx home"
            >
              <Wordmark />
            </Link>
            {!checkout && (
              <nav className={styles.nav} aria-label="AssureVantage Rx">
                {nav.map((item) => (
                  <Link key={item.href} href={item.href}>
                    {item.label}
                  </Link>
                ))}
              </nav>
            )}
            <div
              className={styles.headerActions}
              data-checkout={checkout || undefined}
            >
              <a className={styles.headerPhone} href={tel(RX_BRAND.carePhone)}>
                <Phone size={15} aria-hidden /> {RX_BRAND.carePhone}
              </a>
              {!checkout && (
                <>
                  <Link className={styles.headerSignIn} href={accountLink.href}>
                    {isSignedIn && <CircleUserRound size={16} aria-hidden />}
                    {accountLink.label}
                  </Link>
                  {!account && <EnrollButton compact />}
                  <button
                    ref={menuButton}
                    type="button"
                    className={styles.menuButton}
                    aria-expanded={menuOpen}
                    aria-controls="rx-mobile-nav"
                    onClick={() => setMenuPath(menuOpen ? null : pathname)}
                  >
                    {menuOpen ? <X size={22} /> : <Menu size={22} />}
                    <span className="sr-only">Menu</span>
                  </button>
                </>
              )}
            </div>
          </div>
          {menuOpen && !checkout && (
            <nav
              id="rx-mobile-nav"
              className={styles.mobileNav}
              aria-label="AssureVantage Rx mobile"
            >
              <Link
                href={rxHref("medications")}
                className={styles.mobileNavLead}
                onClick={() => setMenuPath(null)}
              >
                <Search size={18} aria-hidden /> Check my medication
              </Link>
              {nav
                .filter((item) => item.href !== rxHref("medications"))
                .map((item) => (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setMenuPath(null)}
                  >
                    {item.label}
                  </Link>
                ))}
              <div className={styles.mobileNavActions}>
                {!account && !isSignedIn && <EnrollButton />}
                <Link
                  href={accountLink.href}
                  className={styles.mobileSignIn}
                  onClick={() => setMenuPath(null)}
                >
                  {isSignedIn ? (
                    <CircleUserRound size={17} aria-hidden />
                  ) : (
                    <LogIn size={17} aria-hidden />
                  )}{" "}
                  {accountLink.long}
                </Link>
                <a href={tel(RX_BRAND.carePhone)}>
                  <Phone size={16} aria-hidden /> Medication questions: RxValet{" "}
                  {RX_BRAND.carePhone}
                </a>
              </div>
            </nav>
          )}
        </header>

        <main id="rx-main" tabIndex={-1}>
          {children}
        </main>

        <footer className={styles.footer} data-rx-hide-bar>
          <div className={styles.footerInner}>
            <div className={styles.footerBrand}>
              <Wordmark invert />
              <p>
                Prescription savings for your whole household —{" "}
                {RX_FORMULARY_COUNT} medications and strengths at $0, low-cost
                mail order and real people to help.
              </p>
            </div>
            <div>
              <h2>Explore</h2>
              <ul>
                {nav.map((item) => (
                  <li key={item.href}>
                    <Link href={item.href}>{item.label}</Link>
                  </li>
                ))}
                <li>
                  <Link href={accountLink.href}>
                    {isSignedIn ? "My account" : "Member sign in"}
                  </Link>
                </li>
              </ul>
            </div>
            <WhoToCall tone="dark" />
          </div>
          <div className={styles.footerLegal}>
            <p>{RX_DISCLAIMER}</p>
            <p>
              <Link href={rxHref("terms")}>Membership terms</Link> ·{" "}
              <Link href={rxHref("privacy")}>Privacy</Link> · ©{" "}
              {new Date().getFullYear()} AssureVantage. RxValet is a trademark
              of its owner.
            </p>
          </div>
        </footer>

        {!checkout && !account && (
          <div
            className={styles.stickyBar}
            data-show={showStickyBar || undefined}
            aria-hidden={!showStickyBar}
          >
            <div>
              <strong>{monthly}/mo</strong>
              <span>
                {enrollmentOpen
                  ? "covers your whole household"
                  : `Coverage begins ${RX_COVERAGE_STARTS}`}
              </span>
            </div>
            <EnrollButton compact tabIndex={showStickyBar ? 0 : -1} />
          </div>
        )}
      </NotifyProvider>
    </div>
  );
}
