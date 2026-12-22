"use client";

import { useLocale, useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { useRouter } from "@/i18n/navigation";
import type { Locale } from "@/i18n/routing";
import { formatClock, formatNumber } from "@/lib/format";
import { saveMessagingAction } from "./actions";
import { messagingSchema, type Messaging } from "./settings";

const field =
  "w-full rounded-button border border-line-strong bg-surface px-3 py-2 focus:border-brand disabled:opacity-50";

const FIRST = ["days:3", "days:2", "days:1", "hours:6", "hours:3", "hours:2", "hours:1"] as const;
const firstValue = (m: Messaging) =>
  m.reminder.first.kind === "days" ? `days:${m.reminder.first.days}` : `hours:${m.reminder.first.hours}`;
const delayValue = (m: Messaging) =>
  m.followup.delay.kind === "nextMorning" ? "morning" : `hours:${m.followup.delay.hours}`;

/**
 * The owner's timing choices for the reminder and the follow-up (docs/WHATSAPP-AUTOMATION-PLAN.md §8.2). Plain lists, no
 * typed times except the time of day. In manual mode the hour-level choices are off, with a note (D9), because only an
 * automatic sender can act at an exact hour.
 */
export function MessagingForm({ initial, automatic }: { initial: Messaging; automatic: boolean }) {
  const t = useTranslations("Messaging");
  const router = useRouter();
  const locale = useLocale() as Locale;
  // `n` picks the plural form; `shown` is the same number in the screen's digits.
  const amount = (n: number) => ({ n, shown: formatNumber(n, locale) });
  const [m, setM] = useState<Messaging>(initial);
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const set = (fn: (draft: Messaging) => void) => {
    const next = structuredClone(m);
    fn(next);
    setM(next);
    setMsg(null);
  };
  const valid = messagingSchema.safeParse(m).success;

  function save() {
    setMsg(null);
    start(async () => {
      const res = await saveMessagingAction(m);
      if (res.ok) {
        setMsg({ kind: "ok", text: t("saved") });
        router.refresh();
      } else {
        const code = "error" in res ? res.error : "unknown";
        setMsg({ kind: "error", text: t.has(`errors.${code}`) ? t(`errors.${code}`) : t("errors.unknown") });
      }
    });
  }

  const first = m.reminder.first;
  const nextReminder =
    first.kind === "days"
      ? t("next.reminderDays", {
          days: first.days,
          shown: formatNumber(first.days, locale),
          time: formatClock(m.reminder.sendAt, locale),
        })
      : t("next.reminderHours", { hours: first.hours, shown: formatNumber(first.hours, locale) });
  const nextFollow = !m.followup.enabled
    ? t("next.followOff")
    : m.followup.delay.kind === "nextMorning"
      ? t("next.followMorning")
      : t("next.followHours", {
          hours: m.followup.delay.hours,
          shown: formatNumber(m.followup.delay.hours, locale),
        });

  return (
    <div className="flex flex-col gap-5">
      {!automatic && (
        <p className="rounded-card bg-surface-2 p-3 text-[14px] text-muted">{t("manualNote")}</p>
      )}

      <section className="flex flex-col gap-3" aria-labelledby="msg-reminder">
        <div className="flex items-center justify-between gap-3">
          <h3 id="msg-reminder" className="text-[16px] font-semibold">
            {t("reminder.title")}
          </h3>
          <label className="flex items-center gap-2 text-[14px]">
            <input
              type="checkbox"
              checked={m.reminder.enabled}
              onChange={(e) => set((d) => (d.reminder.enabled = e.target.checked))}
            />
            {t("on")}
          </label>
        </div>
        <label className="flex flex-col gap-1">
          <span className="text-[14px] font-medium">{t("reminder.when")}</span>
          <select
            className={field}
            disabled={!m.reminder.enabled}
            value={firstValue(m)}
            onChange={(e) => {
              const [kind, n] = e.target.value.split(":");
              set((d) => {
                d.reminder.first =
                  kind === "days"
                    ? { kind: "days", days: Number(n) as 1 | 2 | 3 }
                    : { kind: "hours", hours: Number(n) as 1 | 2 | 3 | 6 };
              });
            }}
          >
            {FIRST.map((v) => {
              const [kind, n] = v.split(":");
              return (
                <option key={v} value={v} disabled={!automatic && kind === "hours" && firstValue(m) !== v}>
                  {t(`reminder.first.${kind}`, amount(Number(n)))}
                </option>
              );
            })}
          </select>
        </label>
        {first.kind === "days" && (
          <label className="flex flex-col gap-1">
            <span className="text-[14px] font-medium">{t("reminder.sendAt")}</span>
            <input
              type="time"
              className={`${field} num max-w-40`}
              disabled={!m.reminder.enabled || !automatic}
              value={m.reminder.sendAt}
              onChange={(e) => set((d) => (d.reminder.sendAt = e.target.value))}
            />
          </label>
        )}
        <label className="flex flex-col gap-1">
          <span className="text-[14px] font-medium">{t("reminder.second")}</span>
          <select
            className={field}
            disabled={!m.reminder.enabled || !automatic}
            value={m.reminder.second === null ? "none" : String(m.reminder.second)}
            onChange={(e) =>
              set(
                (d) =>
                  (d.reminder.second =
                    e.target.value === "none" ? null : (Number(e.target.value) as 1 | 2 | 3 | 6)),
              )
            }
          >
            <option value="none">{t("reminder.noSecond")}</option>
            {[6, 3, 2, 1].map((h) => (
              <option key={h} value={h}>
                {t("reminder.first.hours", amount(h))}
              </option>
            ))}
          </select>
        </label>
        <p className="text-[14px] text-muted">{m.reminder.enabled ? nextReminder : t("next.reminderOff")}</p>
      </section>

      <section className="flex flex-col gap-3 border-t border-line-soft pt-5" aria-labelledby="msg-follow">
        <div className="flex items-center justify-between gap-3">
          <h3 id="msg-follow" className="text-[16px] font-semibold">
            {t("followup.title")}
          </h3>
          <label className="flex items-center gap-2 text-[14px]">
            <input
              type="checkbox"
              checked={m.followup.enabled}
              onChange={(e) => set((d) => (d.followup.enabled = e.target.checked))}
            />
            {t("on")}
          </label>
        </div>
        <label className="flex flex-col gap-1">
          <span className="text-[14px] font-medium">{t("followup.when")}</span>
          <select
            className={field}
            disabled={!m.followup.enabled || !automatic}
            value={delayValue(m)}
            onChange={(e) =>
              set((d) => {
                d.followup.delay =
                  e.target.value === "morning"
                    ? { kind: "nextMorning" }
                    : { kind: "hours", hours: Number(e.target.value.split(":")[1]) as 1 | 3 };
              })
            }
          >
            <option value="hours:1">{t("followup.hours", amount(1))}</option>
            <option value="hours:3">{t("followup.hours", amount(3))}</option>
            <option value="morning">{t("followup.morning")}</option>
          </select>
        </label>
        <label className="flex items-center gap-2 text-[14px]">
          <input
            type="checkbox"
            disabled={!m.followup.enabled || !automatic}
            checked={m.followup.includeNextVisit}
            onChange={(e) => set((d) => (d.followup.includeNextVisit = e.target.checked))}
          />
          {t("followup.nextVisit")}
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-[14px] font-medium">{t("followup.amount")}</span>
          <select
            className={field}
            disabled={!m.followup.enabled || !automatic}
            value={m.followup.amount}
            onChange={(e) => set((d) => (d.followup.amount = e.target.value as "never" | "when_owed"))}
          >
            <option value="never">{t("followup.amountNever")}</option>
            <option value="when_owed">{t("followup.amountOwed")}</option>
          </select>
          {m.followup.amount === "when_owed" && (
            <span className="text-[13px] text-amber-text">{t("followup.amountWarning")}</span>
          )}
        </label>
        <p className="text-[14px] text-muted">{nextFollow}</p>
      </section>

      <section className="flex flex-col gap-2 border-t border-line-soft pt-5" aria-labelledby="msg-quiet">
        <h3 id="msg-quiet" className="text-[16px] font-semibold">
          {t("quiet.title")}
        </h3>
        <div className="flex flex-wrap items-end gap-3">
          {(["from", "to"] as const).map((k) => (
            <label key={k} className="flex flex-col gap-1">
              <span className="text-[14px] font-medium">{t(`quiet.${k}`)}</span>
              <input
                type="time"
                className={`${field} num w-36`}
                disabled={!automatic}
                value={m.quietHours[k]}
                onChange={(e) => set((d) => (d.quietHours[k] = e.target.value))}
              />
            </label>
          ))}
        </div>
        <p className="text-[13px] text-muted">{t("quiet.hint")}</p>
      </section>

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          disabled={pending || !valid}
          onClick={save}
          className="rounded-button bg-brand px-4 py-2 font-medium text-white hover:bg-brand-hover disabled:opacity-50"
        >
          {t("save")}
        </button>
        {msg && (
          <p
            role={msg.kind === "error" ? "alert" : "status"}
            className={msg.kind === "error" ? "text-red-text-2" : "text-green-text"}
          >
            {msg.text}
          </p>
        )}
      </div>
    </div>
  );
}
