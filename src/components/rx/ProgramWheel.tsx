"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { BadgeCheck, Boxes, Check, Pill, Scale, Syringe, Truck, type LucideIcon } from "lucide-react";
import { RX_PROGRAMS, type RxProgramKey } from "@/lib/rx/content";
import { RX_BRAND } from "@/convex/lib/rxBrand";
import { rxHref } from "@/lib/rx/routes";
import styles from "./rx.module.css";

const ICONS: Record<RxProgramKey, LucideIcon> = {
  "mail-order": Truck,
  formulary: Pill,
  insulin: Syringe,
  glp1: Scale,
  assistance: BadgeCheck,
  sourcing: Boxes,
};

const WHEEL_LABELS: Record<RxProgramKey, string> = {
  "mail-order": "Mail order",
  formulary: "$0 formulary",
  insulin: "Insulin",
  glp1: "GLP-1",
  assistance: "Assistance",
  sourcing: "Sourcing",
};

const SIZE = 440;
const C = SIZE / 2;
const R_OUT = 206;
const R_IN = 116;
const GAP = 0.035; // radians between segments

// Rounded so server and browser trigonometry produce identical markup.
const round = (n: number) => Math.round(n * 100) / 100;

function polar(r: number, a: number) {
  return [round(C + r * Math.cos(a)), round(C + r * Math.sin(a))] as const;
}

function segmentPath(a0: number, a1: number) {
  const [x0, y0] = polar(R_OUT, a0);
  const [x1, y1] = polar(R_OUT, a1);
  const [x2, y2] = polar(R_IN, a1);
  const [x3, y3] = polar(R_IN, a0);
  const large = a1 - a0 > Math.PI ? 1 : 0;
  return `M${x0} ${y0} A${R_OUT} ${R_OUT} 0 ${large} 1 ${x1} ${y1} L${x2} ${y2} A${R_IN} ${R_IN} 0 ${large} 0 ${x3} ${y3}Z`;
}

/** RxValet's "Complete Pharmacy Solution" wheel, made explorable. */
export function ProgramWheel() {
  const [active, setActive] = useState(0);
  const [auto, setAuto] = useState(true);
  const timer = useRef<number | null>(null);

  useEffect(() => {
    if (!auto || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    timer.current = window.setInterval(() => setActive((i) => (i + 1) % RX_PROGRAMS.length), 4800);
    return () => {
      if (timer.current) window.clearInterval(timer.current);
    };
  }, [auto]);

  const choose = (i: number) => {
    setAuto(false);
    setActive(i);
  };

  const n = RX_PROGRAMS.length;
  const step = (Math.PI * 2) / n;
  const start = -Math.PI / 2 - step / 2;
  const program = RX_PROGRAMS[active];
  const Icon = ICONS[program.key];

  return (
    <div className={styles.wheelWrap}>
      <div className={styles.wheel}>
        <svg viewBox={`0 0 ${SIZE} ${SIZE}`} role="group" aria-label="RxValet pharmacy programs">
          <defs>
            <filter id="rx-wheel-shadow" x="-20%" y="-20%" width="140%" height="140%">
              <feDropShadow dx="0" dy="8" stdDeviation="10" floodColor="#020A2E" floodOpacity="0.18" />
            </filter>
          </defs>
          {RX_PROGRAMS.map((p, i) => {
            const a0 = start + i * step + GAP / 2;
            const a1 = start + (i + 1) * step - GAP / 2;
            const mid = (a0 + a1) / 2;
            const isActive = i === active;
            const lift = isActive ? 10 : 0;
            const [ix, iy] = polar((R_OUT + R_IN) / 2, mid);
            const SegIcon = ICONS[p.key];
            return (
              <g
                key={p.key}
                className={styles.wheelSegment}
                data-active={isActive || undefined}
                transform={`translate(${round(Math.cos(mid) * lift)} ${round(Math.sin(mid) * lift)})`}
                role="button"
                tabIndex={0}
                aria-pressed={isActive}
                aria-label={p.title}
                onClick={() => choose(i)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    choose(i);
                  }
                  if (e.key === "ArrowRight" || e.key === "ArrowDown") choose((i + 1) % n);
                  if (e.key === "ArrowLeft" || e.key === "ArrowUp") choose((i - 1 + n) % n);
                }}
                onMouseEnter={() => choose(i)}
              >
                <path d={segmentPath(a0, a1)} fill={p.color} filter={isActive ? "url(#rx-wheel-shadow)" : undefined} />
                <SegIcon x={ix - 17} y={iy - 26} width={34} height={34} color="#fff" strokeWidth={1.8} aria-hidden />
                <text x={ix} y={iy + 26} textAnchor="middle" className={styles.wheelLabel}>
                  {WHEEL_LABELS[p.key]}
                </text>
              </g>
            );
          })}
          <circle cx={C} cy={C} r={R_IN - 12} fill="#fff" />
        </svg>
        <div className={styles.wheelCenter}>
          <Image src={RX_BRAND.mark} alt="" width={64} height={76} aria-hidden />
          <span>Complete pharmacy solution</span>
        </div>
      </div>

      <div className={styles.wheelPanel} aria-live="polite">
        <div className={styles.wheelPanelIcon} style={{ background: program.color }}>
          <Icon size={26} color="#fff" aria-hidden />
        </div>
        <p className={styles.eyebrow}>
          Program {active + 1} of {n}
        </p>
        <h3>{program.title}</h3>
        <p className={styles.wheelLead}>{program.body}</p>
        <ul className={styles.checkList}>
          {program.detail.map((line) => (
            <li key={line}>
              <Check size={18} aria-hidden />
              {line}
            </li>
          ))}
        </ul>
        {program.key === "glp1" && (
          <Link href={rxHref("glp-1")} className={styles.textLink}>
            See GLP-1 prices by dose →
          </Link>
        )}
        {program.key === "formulary" && (
          <Link href={rxHref("medications")} className={styles.textLink}>
            Search the $0 medication list →
          </Link>
        )}
        <div className={styles.wheelDots} role="tablist" aria-label="Choose a program">
          {RX_PROGRAMS.map((p, i) => (
            <button
              key={p.key}
              type="button"
              role="tab"
              aria-selected={i === active}
              aria-label={p.title}
              onClick={() => choose(i)}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
