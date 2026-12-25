"use client";

import { DateInput } from "@/components/ui/date-input";
import { useLocale, useTranslations } from "next-intl";
import { RemoveEntryButton } from "@/features/records/remove-controls";
import { useState, useTransition } from "react";
import { useRouter } from "@/i18n/navigation";
import type { Locale } from "@/i18n/routing";
import { formatNumber, formatDate } from "@/lib/format";
import { createLabOrderAction, setLabDateAction } from "./actions";

export type LabOrderDto = {
  id: string;
  name: string;
  labName: string | null;
  tooth: string | null;
  dueAt: string | null;
  sentOn: string | null;
  receivedOn: string | null;
};

const field = "rounded-button border border-line-strong bg-surface px-3 py-2 focus:border-brand";
const day = (key: string, locale: Locale) => formatDate(new Date(`${key}T12:00:00Z`), locale);

/** Dental lab work: what was sent, to which lab, for which tooth, and when it left and came back. */
export function LabOrders({
  patientId,
  orders,
  canWrite,
  removable = [],
  today,
}: {
  patientId: string;
  orders: LabOrderDto[];
  canWrite: boolean;
  /** Lab orders this person may remove. */
  removable?: string[];
  today: string;
}) {
  const t = useTranslations("Dental.lab");
  const locale = useLocale() as Locale;
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ name: "", labName: "", tooth: "", dueOn: "" });
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const stamp = (orderId: string, which: "sent" | "received") =>
    start(async () => {
      const res = await setLabDateAction({ orderId, which });
      if (res.ok) router.refresh();
      else setError(t("errors.invalid_state"));
    });

  const active = orders
    .filter((o) => !o.receivedOn)
    .sort((a, b) => (a.dueAt ?? "z").localeCompare(b.dueAt ?? "z"));
  const received = orders.filter((o) => o.receivedOn);
  const renderOrders = (orders: LabOrderDto[]) => (
    <ul className="divide-y divide-line-soft">
      {orders.map((o) => {
        const overdue = !o.receivedOn && o.dueAt && o.dueAt.slice(0, 10) < today;
        return (
          <li key={o.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2.5">
            {o.tooth !== null && (
              <span className="num rounded-chip border border-line px-1.5 text-[13px]">{o.tooth}</span>
            )}
            <span className="min-w-0 flex-1 basis-48">
              <span className="block font-medium">{o.name}</span>
              <span className="block text-[13px] text-muted">{o.labName ?? t("noLab")}</span>
            </span>
            <span className="num text-[14px] text-muted">
              {o.dueAt && (
                <span className={overdue ? "text-amber-text" : ""}>
                  {t("dueOn", { date: day(o.dueAt.slice(0, 10), locale) })}
                </span>
              )}
            </span>
            <span className="flex flex-wrap items-center gap-3 text-[14px]">
              {o.sentOn ? (
                <span className="num text-muted">{t("sentOn", { date: day(o.sentOn, locale) })}</span>
              ) : (
                canWrite && (
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() => stamp(o.id, "sent")}
                    className="font-medium text-brand hover:underline"
                  >
                    {t("markSent")}
                  </button>
                )
              )}
              {o.receivedOn ? (
                <span className="num text-good-text">
                  {t("receivedOn", { date: day(o.receivedOn, locale) })}
                </span>
              ) : (
                o.sentOn &&
                canWrite && (
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() => stamp(o.id, "received")}
                    className="font-medium text-brand hover:underline"
                  >
                    {t("markReceived")}
                  </button>
                )
              )}
              {removable.includes(o.id) && <RemoveEntryButton kind="order" id={o.id} />}
            </span>
          </li>
        );
      })}
    </ul>
  );
  return (
    <section className="rounded-card border border-line bg-surface p-5" aria-label={t("title")}>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <h3 className="text-[16px] font-semibold">
          {t("title")} ({formatNumber(active.length, locale)})
        </h3>
        {canWrite && !open && (
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="ms-auto text-[14px] font-medium text-brand hover:underline"
          >
            {t("add")}
          </button>
        )}
      </div>
      {open && (
        <form
          className="mb-4 grid gap-3 rounded-card border border-line p-3 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            setError(null);
            start(async () => {
              const res = await createLabOrderAction({
                patientId,
                name: f.name,
                labName: f.labName || null,
                tooth: f.tooth.trim() || null,
                dueOn: f.dueOn || null,
              });
              if (res.ok) {
                setOpen(false);
                setF({ name: "", labName: "", tooth: "", dueOn: "" });
                router.refresh();
              } else setError(t("errors.invalid"));
            });
          }}
        >
          <label className="flex flex-col gap-1">
            <span className="text-[13px] text-muted">{t("what")}</span>
            <input
              required
              maxLength={120}
              value={f.name}
              onChange={(e) => setF({ ...f, name: e.target.value })}
              placeholder={t("whatExample")}
              className={field}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[13px] text-muted">{t("labName")}</span>
            <input
              maxLength={80}
              value={f.labName}
              onChange={(e) => setF({ ...f, labName: e.target.value })}
              className={field}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[13px] text-muted">{t("tooth")}</span>
            <input
              maxLength={40}
              value={f.tooth}
              onChange={(e) => setF({ ...f, tooth: e.target.value })}
              className={field}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[13px] text-muted">{t("due")}</span>
            <DateInput
              dir="ltr"
              value={f.dueOn}
              min={today}
              onChange={(e) => setF({ ...f, dueOn: e.target.value })}
              className={`${field} num text-start`}
            />
          </label>
          {error && (
            <p role="alert" className="text-[14px] text-red-text-2 sm:col-span-2">
              {error}
            </p>
          )}
          <div className="flex gap-2 sm:col-span-2">
            <button
              type="submit"
              disabled={pending || !f.name.trim()}
              className="rounded-button bg-brand px-4 py-2 font-medium text-white disabled:opacity-50"
            >
              {t("save")}
            </button>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="px-3 py-2 text-muted hover:underline"
            >
              {t("cancel")}
            </button>
          </div>
        </form>
      )}
      {orders.length === 0 ? (
        <p className="text-muted">{t("none")}</p>
      ) : (
        <>
          {renderOrders(active)}
          {received.length > 0 && (
            <details>
              <summary className="cursor-pointer py-2">
                {t("receivedHistory")} ({formatNumber(received.length, locale)})
              </summary>
              {renderOrders(received)}
            </details>
          )}
        </>
      )}
    </section>
  );
}
