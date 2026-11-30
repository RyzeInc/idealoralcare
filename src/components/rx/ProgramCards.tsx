import Link from "next/link";
import { BadgeCheck, Boxes, Check, Pill, Scale, Syringe, Truck, type LucideIcon } from "lucide-react";
import { RX_PROGRAMS, type RxProgramKey } from "@/lib/rx/content";
import { rxHref } from "@/lib/rx/routes";
import { Reveal } from "./Motion";
import styles from "./rx.module.css";

const ICONS: Record<RxProgramKey, LucideIcon> = {
  "mail-order": Truck,
  formulary: Pill,
  insulin: Syringe,
  glp1: Scale,
  assistance: BadgeCheck,
  sourcing: Boxes,
};

const LINKS: Partial<Record<RxProgramKey, { href: string; label: string }>> = {
  formulary: { href: rxHref("medications"), label: "Search the $0 medication list →" },
  glp1: { href: rxHref("glp-1"), label: "See GLP-1 prices by dose →" },
};

/** RxValet's six "Complete Pharmacy Solution" programs, every detail on show. */
export function ProgramCards() {
  return (
    <ul className={styles.programCards}>
      {RX_PROGRAMS.map((program, i) => {
        const Icon = ICONS[program.key];
        const link = LINKS[program.key];
        return (
          <Reveal as="li" key={program.key} delay={(i % 3) * 90} className={styles.programCard}>
            <span className={styles.programIcon} style={{ background: program.color }}>
              <Icon size={24} color="#fff" aria-hidden />
            </span>
            <p className={styles.programShort}>{program.short}</p>
            <h3>{program.title}</h3>
            <p>{program.body}</p>
            <ul className={styles.checkList}>
              {program.detail.map((line) => (
                <li key={line}>
                  <Check size={17} aria-hidden />
                  {line}
                </li>
              ))}
            </ul>
            {link && (
              <Link href={link.href} className={styles.textLink}>
                {link.label}
              </Link>
            )}
          </Reveal>
        );
      })}
    </ul>
  );
}
