import { CreditCard, Pill } from "lucide-react";
import { RX_BRAND } from "@/convex/lib/rxBrand";
import styles from "./rx.module.css";

const tel = (phone: string) => `tel:${phone.replace(/\D/g, "")}`;

/** Which of the two numbers to call: RxValet for medications, Member Services for billing. */
export function WhoToCall({ tone = "light" }: { tone?: "light" | "dark" }) {
  return (
    <div className={styles.whoToCall} data-tone={tone}>
      <p className={styles.whoTitle}>Who to call</p>
      <div className={styles.whoGrid}>
        <div className={styles.whoCard}>
          <p className={styles.whoTopic}>
            <Pill size={18} aria-hidden /> Medications, prices &amp; pharmacies
          </p>
          <p className={styles.whoName}>RxValet Customer Care</p>
          <a className={styles.whoPhone} href={tel(RX_BRAND.carePhone)}>
            {RX_BRAND.carePhone}
          </a>
          <a href={`mailto:${RX_BRAND.careEmail}`}>{RX_BRAND.careEmail}</a>
        </div>
        <div className={styles.whoCard}>
          <p className={styles.whoTopic}>
            <CreditCard size={18} aria-hidden /> Billing, your membership &amp; cancelling
          </p>
          <p className={styles.whoName}>AssureVantage Member Services</p>
          <a className={styles.whoPhone} href={tel(RX_BRAND.memberServicesPhone)}>
            {RX_BRAND.memberServicesPhone}
          </a>
          <a href={`mailto:${RX_BRAND.memberServicesEmail}`}>{RX_BRAND.memberServicesEmail}</a>
          <span>{RX_BRAND.memberServicesHours}</span>
        </div>
      </div>
    </div>
  );
}
