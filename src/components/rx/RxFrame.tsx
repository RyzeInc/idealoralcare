"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { Menu, Phone, X } from "lucide-react";
import { RX_BRAND } from "@/convex/lib/rxBrand";
import { RX_DISCLAIMER, RX_MEMBER_SERVICES } from "@/lib/rx/content";
import { rxHref } from "@/lib/rx/routes";
import { EnrollButton } from "./EnrollButton";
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
 * The AssureVantage Rx site chrome (assurevantage.com/MMARX). A standalone
 * site: every link stays inside /MMARX, and nothing points at the other
 * AssureVantage memberships.
 */
export function RxFrame({ children, checkout = false }: { children: ReactNode; checkout?: boolean }) {
  const pathname = usePathname();
  // The menu belongs to the page it was opened on, so navigating closes it.
  const [menuPath, setMenuPath] = useState<string | null>(null);
  const menuOpen = menuPath === pathname;
  const [scrolled, setScrolled] = useState(false);
  const [showBar, setShowBar] = useState(false);

  useEffect(() => {
    const onScroll = () => {
      setScrolled(window.scrollY > 12);
      setShowBar(window.scrollY > 640);
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  const nav = [
    { href: rxHref("home", "how-it-works"), label: "How it works" },
    { href: rxHref("medications"), label: "$0 medications" },
    { href: rxHref("home", "programs"), label: "Programs" },
    { href: rxHref("glp-1"), label: "GLP-1" },
    { href: rxHref("home", "pricing"), label: "Pricing" },
    { href: rxHref("home", "faq"), label: "FAQ" },
  ];

  return (
    <div className={styles.site}>
      <a className={styles.skip} href="#rx-main">
        Skip to content
      </a>
      <header className={styles.header} data-scrolled={scrolled || undefined}>
        <div className={styles.headerInner}>
          <Link href={rxHref("home")} className={styles.brand} aria-label="AssureVantage Rx home">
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
          <div className={styles.headerActions} data-checkout={checkout || undefined}>
            <a className={styles.headerPhone} href={tel(RX_BRAND.carePhone)}>
              <Phone size={15} aria-hidden /> {RX_BRAND.carePhone}
            </a>
            {!checkout && (
              <>
                <EnrollButton compact />
                <button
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
          <nav id="rx-mobile-nav" className={styles.mobileNav} aria-label="AssureVantage Rx mobile">
            {nav.map((item) => (
              <Link key={item.href} href={item.href} onClick={() => setMenuPath(null)}>
                {item.label}
              </Link>
            ))}
            <a href={tel(RX_BRAND.carePhone)}>
              <Phone size={16} aria-hidden /> RxValet care {RX_BRAND.carePhone}
            </a>
          </nav>
        )}
      </header>

      <main id="rx-main" tabIndex={-1}>
        {children}
      </main>

      <footer className={styles.footer}>
        <div className={styles.footerInner}>
          <div className={styles.footerBrand}>
            <Wordmark invert />
            <p>
              Prescription savings for your whole household — over 1,000 medications at $0, low-cost mail order
              and real people to help.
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
            </ul>
          </div>
          <div>
            <h2>Pharmacy help</h2>
            <ul>
              <li>RxValet Customer Care</li>
              <li>
                <a href={tel(RX_BRAND.carePhone)}>{RX_BRAND.carePhone}</a>
              </li>
              <li>
                <a href={`mailto:${RX_BRAND.careEmail}`}>{RX_BRAND.careEmail}</a>
              </li>
            </ul>
          </div>
          <div>
            <h2>Membership & billing</h2>
            <ul>
              <li>
                <a href={tel(RX_MEMBER_SERVICES.phone)}>{RX_MEMBER_SERVICES.phone}</a>
              </li>
              <li>
                <a href={`mailto:${RX_MEMBER_SERVICES.email}`}>{RX_MEMBER_SERVICES.email}</a>
              </li>
              <li>{RX_MEMBER_SERVICES.hours}</li>
            </ul>
          </div>
        </div>
        <div className={styles.footerLegal}>
          <p>{RX_DISCLAIMER}</p>
          <p>
            <Link href={rxHref("terms")}>Membership terms</Link> · <Link href={rxHref("privacy")}>Privacy</Link> · ©{" "}
            {new Date().getFullYear()} AssureVantage. RxValet is a trademark of its owner.
          </p>
        </div>
      </footer>

      {!checkout && (
        <div className={styles.stickyBar} data-show={showBar || undefined} aria-hidden={!showBar}>
          <div>
            <strong>$19.95/mo</strong>
            <span>covers your whole household</span>
          </div>
          <EnrollButton compact tabIndex={showBar ? 0 : -1} />
        </div>
      )}
    </div>
  );
}
