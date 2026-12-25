"use client";

import { patientHref } from "@/lib/return-to";
import { useLocale, useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { Link, useRouter } from "@/i18n/navigation";
import type { Locale } from "@/i18n/routing";
import { formatDate, formatNumber, formatPhone, formatTime } from "@/lib/format";
import { decideBookingAction, verifyOnlinePatientAction } from "./actions";

export type PendingDto = {
  branchName: string;
  id: string;
  startsAt: string;
  patientId: string;
  patientName: string;
  patientPhone: string;
  newPatient: boolean;
  bookedName: string | null;
  serviceNameAr: string;
  practitionerName: string;
};

/** «حجوزات إلكترونية بانتظار الموافقة»: each can be approved or declined; new patients are flagged for verification. */
export function PendingApprovals({ rows, canDecide }: { rows: PendingDto[]; canDecide: boolean }) {
  const [expanded, setExpanded] = useState(false);
  const visible = expanded ? rows : rows.filter((r, i) => i === 0 || r.bookedName || r.newPatient);
  const t = useTranslations("Booking.approvals");
  const locale = useLocale() as Locale;
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  if (rows.length === 0) return null;
  const decide = (id: string, yes: boolean) =>
    start(async () => {
      setError(null);
      const res = await decideBookingAction({ id, yes });
      if (res.ok) router.refresh();
      else setError(t("error"));
    });
  return (
    <section aria-label={t("title")} className="rounded-card border border-amber-fill/60 bg-amber-bg/40 p-5">
      <h2 className="mb-3 text-[17px] font-semibold">
        {t("title")} · {t("allBranches")}{" "}
        <span className="num text-muted">({formatNumber(rows.length, locale)})</span>
      </h2>
      <ul className="divide-y divide-line-soft">
        {visible.map((r) => {
          const at = new Date(r.startsAt);
          return (
            <li key={r.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
              <span className="num w-36 text-[15px]">
                {formatDate(at, locale, { withYear: false })} · {formatTime(at, locale, { suffix: true })}
              </span>
              <span className="min-w-0 flex-1">
                <Link
                  href={patientHref(r.patientId, { back: "/" })}
                  className="block font-medium hover:underline"
                >
                  {r.patientName}
                </Link>
                <span className="block text-[13px] text-muted">
                  <span dir="ltr" className="num">
                    {formatPhone(r.patientPhone)}
                  </span>{" "}
                  · {r.branchName} · {r.serviceNameAr} · {r.practitionerName}
                </span>
                {r.bookedName && (
                  <span className="mt-1 me-2 inline-block rounded-chip bg-surface px-2 py-0.5 text-[12px] text-amber-text">
                    {t("bookedAs", { name: r.bookedName })}
                  </span>
                )}
                {r.newPatient && (
                  <span className="mt-1 inline-block rounded-chip bg-surface px-2 py-0.5 text-[12px] text-amber-text">
                    {t("newPatient")}
                  </span>
                )}
              </span>
              {canDecide && (
                <span className="flex gap-2">
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() => decide(r.id, true)}
                    className="rounded-button bg-brand px-4 py-1.5 font-medium text-white hover:bg-brand-hover disabled:opacity-50"
                  >
                    {t("approve")}
                  </button>
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() => decide(r.id, false)}
                    className="rounded-button border border-line-strong px-4 py-1.5 font-medium hover:bg-surface"
                  >
                    {t("decline")}
                  </button>
                </span>
              )}
            </li>
          );
        })}
      </ul>
      {visible.length < rows.length && (
        <button type="button" className="py-2 underline" onClick={() => setExpanded(true)}>
          {t("showAll")}
        </button>
      )}
      {error && (
        <p role="alert" className="mt-2 text-[14px] text-red-text-2">
          {error}
        </p>
      )}
    </section>
  );
}

/** In the patient panel: an online patient nobody has checked yet, and the button that says someone did. */
export function VerifyOnlinePatient({ patientId }: { patientId: string }) {
  const t = useTranslations("Booking.approvals");
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2 rounded-control bg-amber-bg px-3 py-2 text-[14px] text-amber-text">
      <span className="flex-1">{t("unverified")}</span>
      <button
        type="button"
        disabled={pending}
        onClick={() =>
          start(async () => {
            const res = await verifyOnlinePatientAction(patientId);
            if (res.ok) router.refresh();
          })
        }
        className="rounded-button border border-amber-fill bg-surface px-3 py-1 font-medium disabled:opacity-50"
      >
        {t("verify")}
      </button>
    </div>
  );
}
