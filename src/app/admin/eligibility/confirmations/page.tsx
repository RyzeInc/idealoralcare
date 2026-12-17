"use client";

import Link from "next/link";
import { useState } from "react";
import { useAction, useConvexAuth, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { errorText } from "@/lib/convex-error-text";

const buttonClass =
  "rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium disabled:opacity-50";
const primaryClass =
  "rounded-lg bg-blue-600 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50";

const dateTime = (ms: number) =>
  new Date(ms).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" });

/**
 * Return files for employers whose staff activate online (convex/lib/groupSites.ts,
 * enrollment "activation"): who confirmed their eligibility, sent back to the
 * employer. Generating a delta marks everyone in it as reported, so the next
 * delta starts where this one ended.
 */
export default function EligibilityConfirmationsPage() {
  const { isAuthenticated } = useConvexAuth();
  const employers = useQuery(api.admin.groupConfirmations.overview, isAuthenticated ? {} : "skip");
  const generate = useAction(api.admin.groupConfirmations.generate);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  async function run(groupId: Id<"groups">, kind: "delta" | "full") {
    setBusy(`${groupId}:${kind}`);
    setNotice(null);
    try {
      const result = await generate({ groupId, kind });
      if (!result.rowCount) {
        setNotice({ tone: "ok", text: "No one new has confirmed since the last return file." });
      } else {
        setNotice({ tone: "ok", text: `${result.fileName} — ${result.rowCount} employee${result.rowCount === 1 ? "" : "s"}.` });
        if (result.url) window.location.assign(result.url);
      }
    } catch (err) {
      setNotice({ tone: "error", text: errorText(err) || "Couldn't build the file." });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold text-slate-900">Eligibility confirmations</h1>
          <p className="mt-2 max-w-3xl text-slate-600">
            Employers who send us every employee and have staff activate online. Send each employer a return file
            of who confirmed: <strong>New confirmations</strong> lists everyone since the last file and marks them
            as sent; <strong>Everyone confirmed</strong> is a full list for reconciling.
          </p>
        </div>
        <Link href="/admin/eligibility" className={buttonClass}>
          Eligibility files
        </Link>
      </div>

      {notice && (
        <p
          role={notice.tone === "error" ? "alert" : "status"}
          className={`rounded-lg border p-3 text-sm ${notice.tone === "error" ? "border-red-200 bg-red-50 text-red-800" : "border-green-200 bg-green-50 text-green-800"}`}
        >
          {notice.text}
        </p>
      )}

      {employers === undefined ? (
        <p className="text-slate-500">Loading…</p>
      ) : employers.length === 0 ? (
        <p className="text-slate-500">No employer activation sites are set up.</p>
      ) : (
        employers.map((employer) => (
          <section key={employer.site} className="rounded-xl border bg-white p-6">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <h2 className="text-xl font-semibold text-slate-900">{employer.name}</h2>
                <p className="text-sm text-slate-500">
                  Staff activate at{" "}
                  <a className="text-blue-700 underline" href={employer.path} target="_blank" rel="noreferrer">
                    assurevantage.com{employer.path}
                  </a>
                </p>
              </div>
              {employer.group && (
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className={primaryClass}
                    disabled={!!busy || employer.unreportedCount === 0}
                    onClick={() => run(employer.group!._id, "delta")}
                  >
                    {busy === `${employer.group._id}:delta` ? "Building…" : `New confirmations (${employer.unreportedCount})`}
                  </button>
                  <button
                    type="button"
                    className={buttonClass}
                    disabled={!!busy || employer.confirmedCount === 0}
                    onClick={() => run(employer.group!._id, "full")}
                  >
                    {busy === `${employer.group._id}:full` ? "Building…" : "Everyone confirmed"}
                  </button>
                </div>
              )}
            </div>

            {!employer.group ? (
              <p className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
                This employer&apos;s group isn&apos;t set up on this deployment yet. Run{" "}
                <code>npx convex run admin/groupSites:configureGroupSites</code>.
              </p>
            ) : (
              <>
                <dl className="mt-4 grid gap-4 sm:grid-cols-4">
                  <div>
                    <dt className="text-xs uppercase tracking-wide text-slate-500">On the eligibility file</dt>
                    <dd className="text-2xl font-semibold">
                      {employer.rosterCount.toLocaleString()}
                      {employer.rosterCapped ? "+" : ""}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs uppercase tracking-wide text-slate-500">Confirmed online</dt>
                    <dd className="text-2xl font-semibold">{employer.confirmedCount.toLocaleString()}</dd>
                  </div>
                  <div>
                    <dt className="text-xs uppercase tracking-wide text-slate-500">Not yet sent back</dt>
                    <dd className="text-2xl font-semibold">{employer.unreportedCount.toLocaleString()}</dd>
                  </div>
                  <div>
                    <dt className="text-xs uppercase tracking-wide text-slate-500">Last confirmation</dt>
                    <dd className="text-sm font-medium">{employer.lastConfirmedAt ? dateTime(employer.lastConfirmedAt) : "—"}</dd>
                  </div>
                </dl>
                {employer.keepCoverage && (
                  <p className="mt-4 text-sm text-slate-600">
                    <strong>Keep-your-coverage cards:</strong> {employer.keepCoverage.saved.toLocaleString()} saved ·{" "}
                    {employer.keepCoverage.continuing.toLocaleString()} continuing on their card after leaving
                    {employer.keepCoverage.failed > 0 && (
                      <span className="text-amber-700">
                        {" "}
                        · {employer.keepCoverage.failed} could not continue (see the member&apos;s activity in User
                        Audit)
                      </span>
                    )}
                  </p>
                )}
                {!employer.group.hasBroker && (
                  <p className="mt-4 text-sm text-slate-500">
                    No broker is set on this group, so activations are tracked but no commission is credited. Set
                    one on <Link className="text-blue-700 underline" href="/admin/hierarchy">Hierarchy</Link>.
                  </p>
                )}
                <h3 className="mt-6 text-sm font-semibold text-slate-800">Return files sent</h3>
                {employer.exports.length === 0 ? (
                  <p className="mt-2 text-sm text-slate-500">None yet.</p>
                ) : (
                  <table className="mt-2 w-full text-left text-sm">
                    <thead className="text-xs uppercase text-slate-500">
                      <tr>
                        <th className="py-2">File</th>
                        <th>Kind</th>
                        <th>Employees</th>
                        <th>Created</th>
                      </tr>
                    </thead>
                    <tbody>
                      {employer.exports.map((file) => (
                        <tr key={file._id} className="border-t">
                          <td className="py-2">
                            {file.url ? (
                              <a className="text-blue-700 underline" href={file.url}>
                                {file.fileName}
                              </a>
                            ) : (
                              file.fileName
                            )}
                          </td>
                          <td>{file.kind === "delta" ? "New confirmations" : "Everyone confirmed"}</td>
                          <td>{file.rowCount.toLocaleString()}</td>
                          <td>{dateTime(file.createdAt)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </>
            )}
          </section>
        ))
      )}
    </div>
  );
}
