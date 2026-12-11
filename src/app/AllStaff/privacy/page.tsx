import { RxFrame } from "@/components/rx/RxFrame";
import { PrivacyPolicyBody } from "@/components/assurevantage/InformationPages";
import { RX_MEMBER_SERVICES } from "@/lib/rx/content";
import { rxMetadata } from "@/lib/rx/metadata";
import styles from "@/components/rx/rx.module.css";

export const metadata = rxMetadata("privacy", "allstaff");

export default function RxPrivacyPage() {
  return (
    <RxFrame>
      <section className={styles.pageHero}>
        <div className={`${styles.container} ${styles.narrow}`}>
          <p className={styles.heroEyebrow}>Your information</p>
          <h1 className={styles.pageTitle}>Privacy policy.</h1>
          <p className={styles.heroLead}>How information is used to operate and support AssureVantage Rx membership.</p>
        </div>
      </section>
      <section className={styles.section}>
        <div className={`${styles.container} ${styles.narrow} ${styles.prose}`}>
          <PrivacyPolicyBody
            providerServices="Pharmacy services, including RxValet's prescription savings, mail-order and GLP-1 programs,"
            support={
              <>
                contact Member Services at{" "}
                <a href={`mailto:${RX_MEMBER_SERVICES.email}`}>{RX_MEMBER_SERVICES.email}</a> or{" "}
                {RX_MEMBER_SERVICES.phone}
              </>
            }
          />
        </div>
      </section>
    </RxFrame>
  );
}
