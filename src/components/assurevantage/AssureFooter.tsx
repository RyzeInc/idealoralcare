"use client";
import { SiteMarketing } from "@/components/health/SiteMarketing";
import type { SiteMarketingFeature } from "@/convex/lib/siteMarketing";
import Image from "next/image";
import { AssureLink as Link } from "./AssureLink";
import styles from "./experience.module.css";
export function AssureFooter() {
  return (
    <footer className={styles.footer}>
      <div className={styles.container}>
        <div className={styles.footerGrid}>
          <div>
            <Link href="/" className={styles.footerLogo}>
              <Image
                src="/brands/assurevantage/logo.png"
                alt="AssureVantage home"
                width={185}
                height={62}
              />
            </Link>
            <p>
              Better access. Greater value.
              <br />
              More peace of mind.
            </p>
            <p>
              Everyday care, mental wellbeing and oral health, with membership
              options that fit your life.
            </p>
          </div>
          <div>
            <h2>Explore services</h2>
            <ul>
              {[
                ["essentials", "Essentials"],
                ["balance-for-life", "Balance for Life"],
                ["oralcare", "Oral Care"],
              ].map(([path, label]) => (
                <li key={path}>
                  <Link href={`/assurevantage/${path}`}>{label}</Link>
                </li>
              ))}
            </ul>
          </div>
          <div>
            <h2>Membership</h2>
            <ul>
              {[
                ["program-plans", "Memberships & pricing"],
                ["how-it-works", "How it works"],
                ["faq", "Questions & answers"],
                ["dashboard", "Member portal"],
                ["help", "Get help"],
              ].map(([path, label]) => (
                <FooterPromotion
                  key={path}
                  feature={
                    path === "faq"
                      ? "faq"
                      : path === "how-it-works"
                        ? "howItWorks"
                        : undefined
                  }
                >
                  <li>
                    <Link href={`/assurevantage/${path}`}>{label}</Link>
                  </li>
                </FooterPromotion>
              ))}
            </ul>
          </div>
          <div>
            <h2>Connect with us</h2>
            <ul>
              <li>
                <Link href="/assurevantage/about">About AssureVantage</Link>
              </li>
              <li>
                <Link href="/assurevantage/for-employers">
                  Employers & brokers
                </Link>
              </li>
              <SiteMarketing feature="blog">
                <li>
                  <Link href="/assurevantage/blog">Guides & resources</Link>
                </li>
              </SiteMarketing>
              <li>
                <a href="mailto:info@assurevantage.com">
                  info@assurevantage.com
                </a>
              </li>
            </ul>
            <p>
              Membership support has a dedicated contact for each program.{" "}
              <Link href="/assurevantage/help">Find your support team →</Link>
            </p>
          </div>
        </div>
        <div className={styles.footerBottom}>
          <div style={{ display: "grid", gap: 8, maxWidth: 850 }}>
            <p>
              These membership programs are not insurance and do not replace
              medical or dental insurance. Included services, discounts,
              eligibility and effective dates follow your selected membership’s
              terms. Oral Care is a separate purchase from Essentials; Balance
              for Life is included with Essentials.
            </p>
            <p>
              Oral Care dental discount plan: THIS PLAN IS NOT INSURANCE and is
              not intended to replace health insurance. This plan does not meet
              the minimum creditable coverage requirements under M.G.L. c.111M
              and 956 CMR 5.00 and is not a Qualified Health Plan under the
              Affordable Care Act. The range of discounts varies by type of
              provider and service. The plan does not pay providers directly;
              members pay for all services at the discounted rate from
              participating providers. A written list of participating
              providers is available upon request. You may cancel within 30 days
              after the effective date or receipt of membership materials
              (whichever is later) for a full refund. Discount Plan
              Organization and administrator: Careington International
              Corporation, 7400 Gaylord Parkway, Frisco, TX 75034;
              800-441-0380. Not available in Vermont or Washington.
            </p>
          </div>
          <div className={styles.footerLegal}>
            <Link href="/assurevantage/terms">Terms & disclosures</Link>
            <Link href="/assurevantage/privacy">Privacy</Link>
          </div>
          <p>
            © {new Date().getFullYear()} AssureVantage. All rights reserved.
          </p>
        </div>
      </div>
    </footer>
  );
}

function FooterPromotion({
  feature,
  children,
}: {
  feature?: SiteMarketingFeature;
  children: React.ReactNode;
}) {
  return feature ? (
    <SiteMarketing feature={feature}>{children}</SiteMarketing>
  ) : (
    <>{children}</>
  );
}
