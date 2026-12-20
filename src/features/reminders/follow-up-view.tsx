"use client";

import { useLocale, useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { Card } from "@/components/ui/card";
import { Link, useRouter } from "@/i18n/navigation";
import type { Locale } from "@/i18n/routing";
import { formatTime } from "@/lib/format";
import { followUpDraftAction, followUpSentAction } from "./actions";
import type { FollowUpDraft, FollowUpRow } from "./follow-up";
import { whatsappLink } from "./template";

const button =
  "inline-flex min-h-9 items-center rounded-button border border-line-strong px-3.5 text-[14px] font-medium hover:bg-surface-2 disabled:opacity-50";

/** Today's finished visits, each with a thank-you message to send from the clinic's WhatsApp. */
export function FollowUps({ rows, canEdit }: { rows: FollowUpRow[]; canEdit: boolean }) {
  const t = useTranslations("FollowUp");
  return (
    <>
      <Card bodyClassName="">
        {rows.length === 0 ? (
          <p className="px-5 py-6 text-[15px] text-muted">{t("empty")}</p>
        ) : (
          <ul className="divide-y divide-line-soft">
            {rows.map((r) => (
              <Row key={r.appointmentId} row={r} />
            ))}
          </ul>
        )}
      </Card>
      {canEdit && (
        <p className="mt-2">
          <Link href="/settings/reminders" className="text-[14px] font-medium text-brand hover:underline">
            {t("edit")}
          </Link>
        </p>
      )}
    </>
  );
}

function Row({ row }: { row: FollowUpRow }) {
  const t = useTranslations("FollowUp");
  const locale = useLocale() as Locale;
  const router = useRouter();
  const [draft, setDraft] = useState<FollowUpDraft | null>(null);
  const [withMoney, setWithMoney] = useState(false);
  const [failed, setFailed] = useState(false);
  const [pending, start] = useTransition();
  const name = locale === "en" && row.patient.nameEn ? row.patient.nameEn : row.patient.nameAr;
  const text = draft ? [draft.text, withMoney && draft.money?.line].filter(Boolean).join("\n") : "";

  return (
    <li className="flex flex-col gap-3 px-5 py-3">
      <div className="flex flex-wrap items-center gap-3">
        <span className="num w-14 text-[14px] text-muted">{formatTime(row.startsAt, locale)}</span>
        <span className="min-w-0 flex-1 text-[16px] font-medium">{name}</span>
        {row.sent && <span className="text-[13px] text-muted">{t("sent")}</span>}
        <button
          type="button"
          disabled={pending}
          aria-expanded={draft !== null}
          className={button}
          onClick={() => {
            setFailed(false);
            if (draft) return setDraft(null);
            start(async () => {
              const res = await followUpDraftAction(row.appointmentId);
              if (res.ok && "draft" in res) {
                setDraft(res.draft);
                setWithMoney(false);
              } else setFailed(true);
            });
          }}
        >
          {t(row.sent ? "again" : "write")}
        </button>
      </div>
      {failed && (
        <p role="alert" className="text-[14px] text-red-text-2">
          {t("failed")}
        </p>
      )}
      {draft && (
        <div className="flex flex-col gap-3">
          <p
            dir="rtl"
            lang="ar"
            className="whitespace-pre-wrap rounded-card border border-wa-line bg-wa-bg p-3 text-[15px] leading-[1.8]"
          >
            {text}
          </p>
          {draft.money && (
            <label className="flex items-center gap-2 text-[15px]">
              <input
                type="checkbox"
                className="size-4"
                checked={withMoney}
                onChange={(e) => setWithMoney(e.target.checked)}
              />
              <span className="num">{t("addAmount", { amount: draft.money.amount })}</span>
            </label>
          )}
          <div className="flex flex-wrap gap-2">
            <a
              href={whatsappLink(draft.phone, text)}
              target="_blank"
              rel="noopener noreferrer"
              className={button}
            >
              {t("open")}
            </a>
            <button
              type="button"
              disabled={pending}
              className={button}
              onClick={() =>
                start(async () => {
                  const res = await followUpSentAction(row.appointmentId);
                  if (!res.ok) return setFailed(true);
                  setDraft(null);
                  router.refresh();
                })
              }
            >
              {t("markSent")}
            </button>
          </div>
        </div>
      )}
    </li>
  );
}
