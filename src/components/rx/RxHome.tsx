"use client";

import Image from "next/image";
import Link from "next/link";
import {
  Baby,
  Brain,
  Check,
  Droplets,
  Eye,
  HeartPulse,
  Bone,
  Flower2,
  Headset,
  PackageCheck,
  ShieldPlus,
  Thermometer,
  Activity,
  Users,
  User,
  Wallet,
  Bug,
} from "lucide-react";
import { RX_BRAND, RX_FORMULARY_COUNT } from "@/convex/lib/rxBrand";
import { CONDITIONS, type ConditionKey } from "@/lib/rx/formulary";
import { RX_STATS, rxFaq, rxSteps } from "@/lib/rx/content";
import { GLP1_MEDICATIONS, lowestPrice } from "@/lib/rx/glp1";
import { RX_INCLUSIONS } from "@/convex/lib/rxCatalog";
import { formatPrice } from "@/lib/health-plans/types";
import { EnrollButton, EnrollmentDate, useRxProduct } from "./EnrollButton";
import { HeroSearch } from "./HeroSearch";
import { CountUp, Reveal } from "./Motion";
import { ProgramCards } from "./ProgramCards";
import { WhoToCall } from "./WhoToCall";
import { useRxSite } from "./useRxSite";
import styles from "./rx.module.css";

const CONDITION_ICONS: Record<ConditionKey, typeof HeartPulse> = {
  allergy: Flower2,
  pain: Bone,
  heart: HeartPulse,
  cholesterol: Activity,
  cold: Thermometer,
  infection: Bug,
  diabetes: Droplets,
  womens: Baby,
  mens: User,
  mental: Brain,
  eye: Eye,
};

function MemberCardVisual() {
  return (
    <div className={styles.cardVisual} aria-hidden>
      <div className={styles.cardVisualInner}>
        <div className={styles.cardVisualTop}>
          <span className={styles.cardVisualBrand}>
            AssureVantage<b>Rx</b>
          </span>
          <Image src={RX_BRAND.logoWhite} alt="" width={86} height={23} />
        </div>
        <p className={styles.cardVisualLabel}>Prescription savings card</p>
        <p className={styles.cardVisualName}>Your household</p>
        <div className={styles.cardVisualGrid}>
          <span>
            BIN<b>••••••</b>
          </span>
          <span>
            PCN<b>•••</b>
          </span>
          <span>
            GROUP<b>•••••••</b>
          </span>
        </div>
        <p className={styles.cardVisualFoot}>Present at 70,000+ pharmacies · Not insurance</p>
      </div>
    </div>
  );
}

export function RxHome() {
  const { monthly, monthlyCents } = useRxProduct();
  const { site, href } = useRxSite();
  const compounded = GLP1_MEDICATIONS.filter((m) => m.solution === "compounded");
  const brand = GLP1_MEDICATIONS.filter((m) => m.solution === "brand");

  return (
    <>
      {/* ── Hero ─────────────────────────────────────────────── */}
      <section className={styles.hero}>
        <div className={styles.heroGlow} aria-hidden>
          <span />
          <span />
          <span />
        </div>
        <div className={styles.heroInner}>
          <div className={styles.heroCopy}>
            <p className={styles.heroEyebrow}>
              {site.partner ? `For ${site.partner.name} · ` : ""}AssureVantage Rx · powered by RxValet
            </p>
            <h1 className={styles.heroTitle}>
              {RX_FORMULARY_COUNT} prescriptions.
              <span className={styles.heroZero}> $0 at the pharmacy.</span>
            </h1>
            <p className={styles.heroLead}>
              One membership covers your whole household for <strong>{monthly} a month</strong> — with low-cost
              mail order, insulin and GLP-1 member pricing, and a real care team when a prescription costs more.
            </p>
            <div className={styles.heroActions}>
              <EnrollButton />
              <Link href={href("medications")} className={styles.ghost}>
                Browse the $0 list
              </Link>
            </div>
            {site.activation && (
              <p className={styles.fine}>
                On {site.activation.employer} payroll deduction?{" "}
                <Link href={href("activate")} className={styles.textLink}>
                  Activate with your employee ID
                </Link>{" "}
                — nothing to pay online.
              </p>
            )}
            <EnrollmentDate />
            <ul className={styles.heroTrust}>
              <li>
                <Check size={16} aria-hidden /> 70,000+ pharmacies
              </li>
              <li>
                <Check size={16} aria-hidden /> One card, whole household
              </li>
              <li>
                <Check size={16} aria-hidden /> Live RxValet care team
              </li>
            </ul>
          </div>
          <div className={styles.heroAside}>
            <MemberCardVisual />
            <HeroSearch />
          </div>
        </div>
      </section>

      {/* ── Stats ────────────────────────────────────────────── */}
      <section className={styles.statBand} aria-label="AssureVantage Rx at a glance">
        <div className={styles.container}>
          <dl className={styles.stats}>
            {RX_STATS.map((stat, i) => (
              <Reveal key={stat.label} delay={i * 90} className={styles.stat}>
                <dt>{stat.label}</dt>
                <dd>
                  <CountUp value={stat.value} suffix={stat.suffix} />
                </dd>
              </Reveal>
            ))}
          </dl>
        </div>
      </section>

      {/* ── Conditions ───────────────────────────────────────── */}
      <section className={styles.section}>
        <div className={styles.container}>
          <Reveal className={styles.sectionHead}>
            <p className={styles.eyebrow}>Medications for</p>
            <h2>Everyday prescriptions your household actually uses.</h2>
            <p>
              The $0 Enhanced formulary covers commonly prescribed acute, preventive and routine medications.
              Pick a need to see what&apos;s on the list.
            </p>
          </Reveal>
          <div className={styles.conditions}>
            {CONDITIONS.map((condition, i) => {
              const Icon = CONDITION_ICONS[condition.key];
              return (
                <Reveal key={condition.key} delay={i * 40}>
                  <Link
                    href={`${href("medications")}?c=${condition.key}`}
                    className={styles.condition}
                  >
                    <span className={styles.conditionIcon}>
                      <Icon size={22} aria-hidden />
                    </span>
                    {condition.label}
                  </Link>
                </Reveal>
              );
            })}
            <Reveal delay={CONDITIONS.length * 40}>
              <Link href={href("medications")} className={`${styles.condition} ${styles.conditionAll}`}>
                <span className={styles.conditionIcon}>
                  <ShieldPlus size={22} aria-hidden />
                </span>
                And much more →
              </Link>
            </Reveal>
          </div>
        </div>
      </section>

      {/* ── How it works ─────────────────────────────────────── */}
      <section className={`${styles.section} ${styles.sectionTint}`} id="how-it-works">
        <div className={styles.container}>
          <Reveal className={styles.sectionHead}>
            <p className={styles.eyebrow}>How it works</p>
            <h2>From enrollment to your first $0 fill.</h2>
          </Reveal>
          <ol className={styles.steps}>
            {rxSteps(monthly).map((step, i) => (
              <Reveal as="li" key={step.title} delay={i * 110} className={styles.step}>
                <span className={styles.stepNum}>{i + 1}</span>
                <h3>{step.title}</h3>
                <p>{step.body}</p>
              </Reveal>
            ))}
          </ol>
        </div>
      </section>

      {/* ── Programs wheel ───────────────────────────────────── */}
      <section className={styles.section} id="programs">
        <div className={styles.container}>
          <Reveal className={styles.sectionHead}>
            <p className={styles.eyebrow}>Your complete pharmacy solution</p>
            <h2>Six programs working for every prescription.</h2>
            <p>Fully integrated savings programs from RxValet, each lowering what your household pays.</p>
          </Reveal>
          <ProgramCards />
        </div>
      </section>

      {/* ── Not on the list ──────────────────────────────────── */}
      <section className={`${styles.section} ${styles.sectionNavy}`}>
        <div className={styles.container}>
          <Reveal className={styles.sectionHead}>
            <p className={styles.eyebrowLight}>Help when medications cost more</p>
            <h2>Not on the $0 list? You&apos;re still covered with savings.</h2>
          </Reveal>
          <div className={styles.tiles}>
            {[
              {
                icon: PackageCheck,
                title: "90-day mail order from $14.95",
                body: "Thousands of medications not on the formulary ship to your door at a fraction of retail.",
              },
              {
                icon: Wallet,
                title: "Prescription Assistance",
                body: "Taking something that costs over $200? RxValet helps you apply for assistance programs — many members save hundreds, sometimes thousands, a year.",
              },
              {
                icon: Headset,
                title: "A live care team",
                body: `You're not expected to figure it out alone. Call RxValet Customer Care at ${RX_BRAND.carePhone} whenever questions come up.`,
              },
            ].map((tile, i) => (
              <Reveal key={tile.title} delay={i * 100} className={styles.tile}>
                <tile.icon size={28} aria-hidden />
                <h3>{tile.title}</h3>
                <p>{tile.body}</p>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* ── GLP-1 teaser ─────────────────────────────────────── */}
      <section className={styles.section}>
        <div className={`${styles.container} ${styles.split}`}>
          <Reveal className={styles.glpPhoto}>
            <Image
              src="/rx/glp1-consult.jpg"
              alt="A clinician reviewing a GLP-1 prescription with a patient"
              fill
              sizes="(max-width: 900px) 100vw, 50vw"
            />
            <span className={styles.glpBadge}>
              GLP-1
              <small>Weight-loss program</small>
            </span>
          </Reveal>
          <Reveal delay={120}>
            <p className={styles.eyebrow}>GLP-1 weight management</p>
            <h2 className={styles.splitTitle}>Multiple GLP-1 solutions. Great value.</h2>
            <p>
              From low-cost compounded options to FDA-approved brand-name medication at one flat monthly member
              price. Shipping is always included.
            </p>
            <div className={styles.glpFrom}>
              <div>
                <span>Compounded</span>
                <strong>from ${lowestPrice(compounded)}</strong>
                <small>/mo · semaglutide & tirzepatide</small>
              </div>
              <div>
                <span>FDA-approved brands</span>
                <strong>from ${lowestPrice(brand)}</strong>
                <small>/mo · pills or pens</small>
              </div>
            </div>
            <Link href={href("glp-1")} className={styles.button}>
              Compare GLP-1 prices by dose
            </Link>
            <p className={styles.fine}>
              Medication prices are on top of your {monthly}/mo membership, so compounded GLP-1 starts at{" "}
              {formatPrice(lowestPrice(compounded) * 100 + monthlyCents)}/mo all in. Prescription required.
              Compounded medications are not FDA-approved. Starter-dose prices; maintenance doses cost more.
            </p>
          </Reveal>
        </div>
      </section>

      {/* ── Pricing ──────────────────────────────────────────── */}
      <section className={`${styles.section} ${styles.sectionTint}`} id="pricing" data-rx-hide-bar>
        <div className={`${styles.container} ${styles.pricingGrid}`}>
          <Reveal>
            <p className={styles.eyebrow}>Simple pricing</p>
            <h2 className={styles.splitTitle}>One price. Everyone at home.</h2>
            <p>
              No per-person fees and no tiers to compare. Your AssureVantage Rx membership card works for every
              member of your household.
            </p>
            <div className={styles.household}>
              <Users size={22} aria-hidden />
              <span>You and your family members at home — one card, one monthly price.</span>
            </div>
          </Reveal>
          <Reveal delay={120} className={styles.priceCard}>
            <div className={styles.priceCardHead}>
              <span>AssureVantage Rx</span>
              <small>Member + household</small>
            </div>
            <p className={styles.priceBig}>
              {monthly}
              <span>/month</span>
            </p>
            <ul className={styles.checkList}>
              {RX_INCLUSIONS.map((line) => (
                <li key={line}>
                  <Check size={18} aria-hidden />
                  {line}
                </li>
              ))}
            </ul>
            <EnrollButton label="Enroll my household" />
            <EnrollmentDate tone="light" />
            <p className={styles.fine}>
              Monthly membership. Not insurance. Your effective date appears on your member card.
            </p>
          </Reveal>
        </div>
      </section>

      {/* ── FAQ ──────────────────────────────────────────────── */}
      <section className={styles.section} id="faq">
        <div className={`${styles.container} ${styles.narrow}`}>
          <Reveal className={styles.sectionHead}>
            <p className={styles.eyebrow}>Questions</p>
            <h2>Everything you need to know.</h2>
          </Reveal>
          <div className={styles.faq}>
            {rxFaq(monthly).map(({ q, a, checker }, i) => (
              <details key={q} open={i < 2}>
                <summary>{q}</summary>
                <p>{a}</p>
                {checker && (
                  <div className={styles.faqChecker}>
                    <HeroSearch inline />
                  </div>
                )}
              </details>
            ))}
          </div>
          <Reveal className={styles.faqWho}>
            <WhoToCall />
          </Reveal>
        </div>
      </section>

      {/* ── Closing CTA ──────────────────────────────────────── */}
      <section className={styles.closing} data-rx-hide-bar>
        <div className={styles.container}>
          <Reveal>
            <h2>Feel better about what you pay at the pharmacy.</h2>
            <p>
              {RX_FORMULARY_COUNT} medications and strengths at $0 for your whole household — {monthly} a month.
            </p>
            <div className={styles.heroActions}>
              <EnrollButton variant="light" />
              <a className={styles.ghost} href={`tel:${RX_BRAND.carePhone.replace(/\D/g, "")}`}>
                Questions? {RX_BRAND.carePhone}
              </a>
            </div>
            <EnrollmentDate />
          </Reveal>
        </div>
      </section>
    </>
  );
}
