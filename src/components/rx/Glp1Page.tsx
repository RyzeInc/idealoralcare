"use client";

import Image from "next/image";
import { useState } from "react";
import { Check, FlaskConical, Phone, Pill, ShieldCheck, Syringe, Truck } from "lucide-react";
import { RX_BRAND } from "@/convex/lib/rxBrand";
import {
  GLP1_DISCLOSURES,
  GLP1_MEDICATIONS,
  RXVALET_DIRECT_ALSO,
  lowestPrice,
  type Glp1Solution,
} from "@/lib/rx/glp1";
import { formatPrice } from "@/lib/health-plans/types";
import { EnrollButton, EnrollmentDate, useRxProduct } from "./EnrollButton";
import { Reveal } from "./Motion";
import styles from "./rx.module.css";

const SOLUTIONS: { key: Glp1Solution; tag: string; title: string; points: string[] }[] = [
  {
    key: "compounded",
    tag: "Solution 1 — Lowest cost",
    title: "Compounded GLP-1",
    points: [
      "Same active ingredients as Wegovy®/Ozempic® and Zepbound®/Mounjaro®",
      "Monthly vials, starter to maintenance doses",
      "2-day shipping included",
    ],
  },
  {
    key: "brand",
    tag: "Solution 2 — FDA-approved brands",
    title: "RxValet Direct",
    points: ["One flat price you know before you fill", "Pills or pens — oral and injectable options", "Shipping included"],
  },
];

const usd = (n: number) => `$${n.toLocaleString("en-US")}`;

export function Glp1Page() {
  const [medKey, setMedKey] = useState(GLP1_MEDICATIONS[0].key);
  const [doseIndex, setDoseIndex] = useState(0);
  const med = GLP1_MEDICATIONS.find((m) => m.key === medKey)!;
  const dose = med.doses[Math.min(doseIndex, med.doses.length - 1)];
  const max = Math.max(...med.doses.map((d) => d.monthlyUsd));
  const { monthly, monthlyCents } = useRxProduct();
  const allIn = (usd: number) => formatPrice(usd * 100 + monthlyCents);

  const pick = (key: string) => {
    setMedKey(key);
    setDoseIndex(0);
  };

  return (
    <>
      <section className={styles.glpHero}>
        <div className={styles.glpHeroInner}>
          <div>
            <p className={styles.heroEyebrow}>GLP-1 Weight-Loss Program · powered by RxValet</p>
            <h1 className={styles.heroTitle}>
              Multiple GLP-1 solutions.
              <span className={styles.heroZero}> Great value.</span>
            </h1>
            <p className={styles.heroLead}>
              Getting started with GLP-1 therapy doesn&apos;t have to be confusing or expensive. AssureVantage Rx
              members get RxValet&apos;s flat monthly prices — from low-cost compounded options to FDA-approved
              brands. Shipping is always included.
            </p>
            <div className={styles.heroActions}>
              <a className={styles.enroll} href={`tel:${RX_BRAND.carePhone.replace(/\D/g, "")}`}>
                <Phone size={18} aria-hidden /> Talk to a care specialist
              </a>
              <a href="#prices" className={styles.ghost}>
                See prices by dose
              </a>
            </div>
          </div>
          <div className={styles.glpHeroPhoto}>
            <Image
              src="/rx/glp1-consult.jpg"
              alt="A clinician reviewing a prescription with a patient"
              fill
              priority
              sizes="(max-width: 900px) 100vw, 45vw"
            />
          </div>
        </div>
      </section>

      <section className={styles.section}>
        <div className={styles.container}>
          <div className={styles.solutions}>
            {SOLUTIONS.map((solution, i) => {
              const meds = GLP1_MEDICATIONS.filter((m) => m.solution === solution.key);
              return (
                <Reveal key={solution.key} delay={i * 120} className={styles.solution} data-solution={solution.key}>
                  <p className={styles.solutionTag}>{solution.tag}</p>
                  <h2>{solution.title}</h2>
                  <ul className={styles.solutionPrices}>
                    {meds.map((m) => (
                      <li key={m.key}>
                        <span>{m.name}</span>
                        <span>
                          from <strong>{usd(lowestPrice([m]))}</strong>/mo
                        </span>
                      </li>
                    ))}
                  </ul>
                  <ul className={styles.checkList}>
                    {solution.points.map((p) => (
                      <li key={p}>
                        <Check size={18} aria-hidden />
                        {p}
                      </li>
                    ))}
                  </ul>
                </Reveal>
              );
            })}
          </div>
        </div>
      </section>

      <section className={`${styles.section} ${styles.sectionTint}`} id="prices">
        <div className={styles.container}>
          <Reveal className={styles.sectionHead}>
            <p className={styles.eyebrow}>Your monthly price, by dose</p>
            <h2>Know your price before you fill.</h2>
            <p>
              Choose a medication and dose. Medication prices are flat monthly member costs, paid on top of your{" "}
              {monthly}/mo AssureVantage Rx membership.
            </p>
          </Reveal>
          <div className={styles.doseExplorer}>
            <div className={styles.medPicker} role="tablist" aria-label="GLP-1 medications">
              {(["compounded", "brand"] as const).map((sol) => (
                <div key={sol} className={styles.medPickerGroup}>
                  <p>{sol === "compounded" ? "Compounded" : "FDA-approved brands"}</p>
                  {GLP1_MEDICATIONS.filter((m) => m.solution === sol).map((m) => (
                    <button
                      key={m.key}
                      type="button"
                      role="tab"
                      aria-selected={m.key === medKey}
                      onClick={() => pick(m.key)}
                    >
                      <span>
                        {m.route === "oral" ? <Pill size={16} aria-hidden /> : <Syringe size={16} aria-hidden />}
                        {m.name}
                        {m.solution === "compounded" && <small>{m.form}</small>}
                      </span>
                      <span>from {usd(lowestPrice([m]))}</span>
                    </button>
                  ))}
                </div>
              ))}
            </div>
            <div className={styles.dosePanel} role="tabpanel" aria-live="polite">
              <div className={styles.dosePanelHead}>
                <div>
                  <h3>{med.name}</h3>
                  <p>
                    {med.form} · {med.supply} · {med.route === "oral" ? "Taken by mouth" : "Injection"}
                  </p>
                </div>
                <span className={styles.solutionBadge} data-solution={med.solution}>
                  {med.solution === "compounded" ? (
                    <>
                      <FlaskConical size={14} aria-hidden /> Compounded
                    </>
                  ) : (
                    <>
                      <ShieldCheck size={14} aria-hidden /> FDA-approved brand
                    </>
                  )}
                </span>
              </div>
              <div className={styles.doseButtons} role="group" aria-label="Dose">
                {med.doses.map((d, i) => (
                  <button
                    key={d.dose}
                    type="button"
                    aria-pressed={i === doseIndex}
                    onClick={() => setDoseIndex(i)}
                  >
                    {d.dose}
                  </button>
                ))}
              </div>
              <p className={styles.dosePrice}>
                <span key={`${med.key}-${dose.dose}`}>{usd(dose.monthlyUsd)}</span>
                <small>/month · shipping included</small>
              </p>
              <p className={styles.allIn}>
                {usd(dose.monthlyUsd)} medication + {monthly} membership ={" "}
                <strong>{allIn(dose.monthlyUsd)}/mo</strong> in total
              </p>
              <p className={styles.fine}>
                {dose.starter
                  ? "Starter dose — this price applies to months 1–2."
                  : "Maintenance dose — your prescriber sets your dose schedule."}
              </p>
              <div className={styles.doseBars} aria-hidden>
                {med.doses.map((d, i) => (
                  <button
                    type="button"
                    tabIndex={-1}
                    key={d.dose}
                    data-active={i === doseIndex || undefined}
                    onClick={() => setDoseIndex(i)}
                  >
                    <span style={{ height: `${Math.max(14, (d.monthlyUsd / max) * 100)}%` }}>
                      <b>{usd(d.monthlyUsd)}</b>
                    </span>
                    <small>{d.dose}</small>
                  </button>
                ))}
              </div>
              {med.note && <p className={styles.fine}>{med.note}</p>}
            </div>
          </div>
          <Reveal className={styles.alsoAvailable}>
            <p>
              <strong>Also through RxValet Direct:</strong>{" "}
              {RXVALET_DIRECT_ALSO.map((m) => `${m.name} ${usd(m.monthlyUsd)}/mo`).join(" and ")}, plus your
              membership.
            </p>
          </Reveal>
        </div>
      </section>

      <section className={styles.section}>
        <div className={styles.container}>
          <Reveal className={styles.sectionHead}>
            <p className={styles.eyebrow}>How it works</p>
            <h2>Three steps to your best-value GLP-1.</h2>
          </Reveal>
          <ol className={`${styles.steps} ${styles.stepsThree}`}>
            {[
              {
                icon: Phone,
                title: "Talk to RxValet",
                body: "A Customer Care Specialist reviews your prescription and finds your best-value option.",
              },
              {
                icon: ShieldCheck,
                title: "We handle the details",
                body: "RxValet confirms your address, obtains the prescription and ships it.",
              },
              {
                icon: Truck,
                title: "Stay on track",
                body: "Delivered in two days, with refills managed for you.",
              },
            ].map((step, i) => (
              <Reveal as="li" key={step.title} delay={i * 110} className={styles.step}>
                <span className={styles.stepNum}>{i + 1}</span>
                <h3>{step.title}</h3>
                <p>{step.body}</p>
              </Reveal>
            ))}
          </ol>
        </div>
      </section>

      <section className={styles.closing} data-rx-hide-bar>
        <div className={styles.container}>
          <Reveal>
            <h2>Find your best-value GLP-1.</h2>
            <p>
              Member pricing comes with your AssureVantage Rx membership. Your RxValet Customer Care Specialist can
              get you started today.
            </p>
            <div className={styles.heroActions}>
              <EnrollButton variant="light" />
              <a className={styles.ghost} href={`tel:${RX_BRAND.carePhone.replace(/\D/g, "")}`}>
                Call {RX_BRAND.carePhone}
              </a>
            </div>
            <EnrollmentDate />
          </Reveal>
        </div>
      </section>

      <section className={styles.disclosures} data-rx-hide-bar>
        <div className={styles.container}>
          {GLP1_DISCLOSURES.map((line) => (
            <p key={line}>{line}</p>
          ))}
        </div>
      </section>
    </>
  );
}
