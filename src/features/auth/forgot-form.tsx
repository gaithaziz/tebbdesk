"use client";

import { useLocale, useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { Link } from "@/i18n/navigation";
import { requestResetAction } from "./account-actions";

const inputClass = "w-full rounded-button border border-line-strong bg-surface px-3 py-2 focus:border-brand";

/** Asks for a reset link. The answer is always the same, so it never says whether the email has an account. */
export function ForgotForm() {
  const t = useTranslations("Auth.forgot");
  const locale = useLocale();
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  if (sent)
    return (
      <div className="flex flex-col gap-4">
        <h2 className="text-[17px] font-semibold">{t("sentTitle")}</h2>
        <p className="text-ink-2">{t("sent")}</p>
        <button type="button" className="min-h-11 text-brand" onClick={() => setSent(false)}>
          {t("retry")}
        </button>
        <Link href="/login" className="text-[14px] font-medium text-brand">
          {t("back")}
        </Link>
      </div>
    );
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        const email = String(new FormData(e.currentTarget).get("email") ?? "");
        start(async () => {
          const res = await requestResetAction({ email, locale });
          if (res.ok) setSent(true);
          else setError(t("invalid"));
        });
      }}
    >
      <p className="text-muted">{t("body")}</p>
      <label className="flex flex-col gap-1.5">
        <span className="text-[14px] text-muted">{t("email")}</span>
        <input name="email" type="email" autoComplete="username" required dir="ltr" className={inputClass} />
      </label>
      {error && (
        <p role="alert" className="text-[14px] text-red-text-2">
          {error}
        </p>
      )}
      <button
        type="submit"
        disabled={pending}
        className="rounded-button bg-brand px-4 py-2.5 font-medium text-white hover:bg-brand-hover disabled:opacity-70"
      >
        {pending ? t("sending") : t("submit")}
      </button>
      <Link href="/login" className="text-[14px] font-medium text-brand">
        {t("back")}
      </Link>
    </form>
  );
}
