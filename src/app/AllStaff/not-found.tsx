import Link from "next/link";
import type { Metadata } from "next";
import { RxFrame } from "@/components/rx/RxFrame";
import { HeroSearch } from "@/components/rx/HeroSearch";
import { rxHref } from "@/lib/rx/routes";
import styles from "@/components/rx/rx.module.css";

export const metadata: Metadata = {
  title: "Page not found — AssureVantage Rx for AllStaff",
  robots: { index: false, follow: false },
};

/** The Rx site's 404: its own header, a medication search and a way home. */
export default function RxNotFound() {
  return (
    <RxFrame>
      <section className={styles.pageHero}>
        <div className={`${styles.container} ${styles.notFound}`}>
          <div>
            <p className={styles.heroEyebrow}>Page not found</p>
            <h1 className={styles.pageTitle}>We couldn&apos;t find that page.</h1>
            <p className={styles.heroLead}>
              The link may be old or mistyped. You can check a medication right here, or head back to the
              AssureVantage Rx home page.
            </p>
            <div className={styles.heroActions}>
              <Link href={rxHref("home", undefined, "allstaff")} className={styles.enroll}>
                Go to the home page
              </Link>
              <Link href={rxHref("medications", undefined, "allstaff")} className={styles.ghost}>
                Browse the $0 list
              </Link>
            </div>
          </div>
          <HeroSearch />
        </div>
      </section>
    </RxFrame>
  );
}
