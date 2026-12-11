"use client";

import { usePathname } from "next/navigation";
import { createContext, useCallback, useContext, useId, useRef, useState, type ReactNode } from "react";
import { useMutation } from "convex/react";
import { ConvexError } from "convex/values";
import { BellRing, CheckCircle2, X } from "lucide-react";
import { api } from "@/convex/_generated/api";
import { useRxSite } from "./useRxSite";
import styles from "./rx.module.css";

const NotifyContext = createContext<(() => void) | null>(null);

/** Opens the "Get notified when enrollment opens" dialog; null outside the Rx frame. */
export function useOpenNotify() {
  return useContext(NotifyContext);
}

type Status = { state: "idle" | "sending" } | { state: "done"; channel: "email" | "phone" } | { state: "error"; message: string };

/** One sign-up dialog for the whole Rx site, opened by every "Get notified" button. */
export function NotifyProvider({ children }: { children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const pathname = usePathname();
  const { site } = useRxSite();
  const join = useMutation(api.newsletter.joinRxWaitlist);
  const [contact, setContact] = useState("");
  const [status, setStatus] = useState<Status>({ state: "idle" });
  const inputId = useId();

  const open = useCallback(() => {
    setStatus((s) => (s.state === "done" ? s : { state: "idle" }));
    dialog.current?.showModal();
  }, []);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setStatus({ state: "sending" });
    try {
      const { channel } = await join({ contact, source: pathname });
      setStatus({ state: "done", channel });
    } catch (err) {
      setStatus({
        state: "error",
        message:
          err instanceof ConvexError && typeof err.data === "string"
            ? err.data
            : "That didn't go through. Check your connection and try again.",
      });
    }
  };

  return (
    <NotifyContext.Provider value={open}>
      {children}
      <dialog
        ref={dialog}
        className={styles.notifyDialog}
        aria-labelledby={`${inputId}-title`}
        onClick={(e) => {
          // A click on the backdrop lands on the dialog element itself.
          if (e.target === e.currentTarget) e.currentTarget.close();
        }}
      >
        <div className={styles.notifyBody}>
          <button
            type="button"
            className={styles.notifyClose}
            onClick={() => dialog.current?.close()}
            aria-label="Close"
          >
            <X size={20} />
          </button>
          {status.state === "done" ? (
            <div className={styles.notifyDone}>
              <CheckCircle2 size={40} aria-hidden />
              <h2 id={`${inputId}-title`}>You&apos;re on the list.</h2>
              <p>
                We&apos;ll {status.channel === "email" ? "email" : "text"} you as soon as enrollment opens. Coverage
                begins {site.coverageStarts}.
              </p>
              <button type="button" className={styles.button} onClick={() => dialog.current?.close()}>
                Done
              </button>
            </div>
          ) : (
            <form onSubmit={submit}>
              <span className={styles.notifyIcon}>
                <BellRing size={24} aria-hidden />
              </span>
              <h2 id={`${inputId}-title`}>Get notified when enrollment opens</h2>
              <p>
                AssureVantage Rx coverage begins <strong>{site.coverageStarts}</strong>. Leave your email or mobile
                number and we&apos;ll tell you the moment you can enroll.
              </p>
              <label htmlFor={inputId} className={styles.notifyLabel}>
                Email or mobile number
              </label>
              <input
                id={inputId}
                className={styles.notifyInput}
                type="text"
                autoComplete="email"
                inputMode="email"
                required
                maxLength={254}
                placeholder="you@example.com or (555) 555-0100"
                value={contact}
                onChange={(e) => setContact(e.target.value)}
                aria-invalid={status.state === "error" || undefined}
                aria-describedby={`${inputId}-note`}
              />
              {status.state === "error" && (
                <p className={styles.notifyError} role="alert">
                  {status.message}
                </p>
              )}
              <button type="submit" className={styles.enroll} disabled={status.state === "sending"}>
                {status.state === "sending" ? "Saving…" : "Notify me"}
              </button>
              <p id={`${inputId}-note`} className={styles.fine}>
                We&apos;ll only use this to tell you when AssureVantage Rx enrollment opens. Message and data rates
                may apply to texts.
              </p>
            </form>
          )}
        </div>
      </dialog>
    </NotifyContext.Provider>
  );
}
