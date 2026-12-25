"use client";

import { useLocale, useTranslations } from "next-intl";
import { useRef, useState, useTransition } from "react";
import { useRouter } from "@/i18n/navigation";
import type { Locale } from "@/i18n/routing";
import { formatNumber } from "@/lib/format";
import { setMessageTextAction } from "@/features/admin/actions";
import { saveMessageTextAction } from "./actions";
import { REMINDER_MAX, MESSAGE_FIELDS, validateMessageText, type MessageField } from "./custom-text";
import { MessagePreview } from "./message-preview";

/** The editor for one of a clinic's message texts (the platform admin passes `clinicId`; the clinic itself doesn't): placeholder chips insert at the cursor, a live preview uses sample data. */
export function ReminderTextForm({
  clinicId,
  field,
  label,
  initial,
  defaultText,
  sample,
}: {
  clinicId?: string;
  field: MessageField;
  label: string;
  initial: string;
  defaultText: string;
  sample: Record<string, string>;
}) {
  const t = useTranslations("ReminderText");
  const locale = useLocale() as Locale;
  const router = useRouter();
  const ref = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState(initial || defaultText);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [pending, start] = useTransition();
  const check = validateMessageText(field, text);

  function insert(name: string) {
    const el = ref.current;
    const token = `{${name}}`;
    if (!el) return setText((v) => v + token);
    const s = el.selectionStart ?? text.length;
    const e = el.selectionEnd ?? text.length;
    const next = text.slice(0, s) + token + text.slice(e);
    setText(next);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(s + token.length, s + token.length);
    });
  }

  function save(value: string) {
    setMessage(null);
    start(async () => {
      const res = clinicId
        ? await setMessageTextAction({ clinicId, field, text: value })
        : await saveMessageTextAction({ field, text: value });
      if (res.ok) {
        setMessage({ kind: "ok", text: t(value.trim() ? "saved" : "resetDone") });
        router.refresh();
      } else {
        const code = "error" in res ? res.error : "unknown";
        setMessage({
          kind: "error",
          text: t.has(`errors.${code}`) ? t(`errors.${code}`) : t("errors.unknown"),
        });
      }
    });
  }

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          save(text);
        }}
      >
        <label htmlFor={field} className="sr-only">
          {label}
        </label>
        <div className="flex flex-wrap gap-2" aria-label={t("insert")}>
          {MESSAGE_FIELDS[field].placeholders.map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => insert(p)}
              className="inline-flex h-8 items-center rounded-chip border border-line-strong px-2.5 text-[13px] hover:bg-surface-3"
            >
              {t(`placeholders.${p}`)}
            </button>
          ))}
        </div>
        <textarea
          id={field}
          ref={ref}
          rows={field === "reminderText" || field === "followupText" ? 5 : 3}
          value={text}
          maxLength={REMINDER_MAX + 50}
          onChange={(e) => setText(e.target.value)}
          aria-describedby={`${field}-help`}
          className="w-full rounded-button border border-line-strong bg-surface px-3.5 py-3 text-[15px] leading-[1.8] outline-none focus:border-brand focus:ring-4 focus:ring-brand/10"
        />
        <p id={`${field}-help`} className="flex justify-between gap-4 text-[13px] text-muted">
          <span>{check.ok ? t("help") : t(`errors.${check.error}`)}</span>
          <span className="num">
            {formatNumber(text.trim().length, locale)}/{formatNumber(REMINDER_MAX, locale)}
          </span>
        </p>
        {message && (
          <p
            role={message.kind === "error" ? "alert" : "status"}
            className={`rounded-control px-3 py-2 text-[14px] ${message.kind === "error" ? "bg-red-bg text-red-text" : "bg-wa-bg text-wa-text"}`}
          >
            {message.text}
          </p>
        )}
        <div className="flex flex-wrap gap-3">
          <button
            type="submit"
            disabled={pending || !check.ok}
            className="h-11 rounded-button bg-brand px-5 text-[15px] font-medium text-white hover:bg-brand-hover disabled:opacity-60"
          >
            {t("save")}
          </button>
          <button
            type="button"
            disabled={pending}
            onClick={() => {
              setText(defaultText);
              save("");
            }}
            className="h-11 rounded-button border border-line-strong px-4 text-[15px] hover:bg-surface-3"
          >
            {t("reset")}
          </button>
        </div>
      </form>
      <div>
        <p className="mb-2 text-[14px] font-medium text-ink-2">{t("preview")}</p>
        <MessagePreview text={text} sample={sample} />
        <p className="mt-2 text-[13px] text-muted">{t("previewNote")}</p>
      </div>
    </div>
  );
}
