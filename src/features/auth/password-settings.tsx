"use client";

import { PasswordInput } from "@/components/ui/password-input";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { changeOneTimePasswordAction } from "@/features/auth/password-actions";

const field =
  "h-11 w-full rounded-button border border-line-strong bg-surface px-3.5 text-[15px] outline-none transition-colors hover:border-faint focus:border-brand focus:ring-4 focus:ring-brand/10";

/**
 * Change your own password (staff «الأمان» page and the admin console settings): the current password is checked on the server (limited to 10 wrong guesses
 * per 15 minutes), the other sessions are signed out, this one stays.
 */
export function ChangePasswordSettings() {
  const t = useTranslations("AccountSettings.password");
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, start] = useTransition();

  return (
    <form
      className="flex max-w-md flex-col gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        setSaved(false);
        if (next !== again) return setError(t("errors.mismatch"));
        start(async () => {
          const res = await changeOneTimePasswordAction({ current, next });
          if (!res.ok) return setError(t(`errors.${res.error}`));
          setCurrent("");
          setNext("");
          setAgain("");
          setSaved(true);
        });
      }}
    >
      <div className="flex flex-col gap-1.5">
        <label htmlFor="password-settings-1" className="text-[14px] font-medium text-ink-2">
          {t("current")}
        </label>
        <PasswordInput
          id="password-settings-1"
          required
          dir="ltr"
          autoComplete="current-password"
          value={current}
          onChange={(e) => setCurrent(e.target.value)}
          className={field}
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="new-password" className="text-[14px] font-medium text-ink-2">
          {t("next")}
        </label>
        <PasswordInput
          id="new-password"
          required
          dir="ltr"
          minLength={10}
          autoComplete="new-password"
          aria-describedby="new-password-hint"
          value={next}
          onChange={(e) => setNext(e.target.value)}
          className={field}
        />
        <span id="new-password-hint" className="text-[13px] text-muted">
          {t("hint")}
        </span>
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="password-settings-2" className="text-[14px] font-medium text-ink-2">
          {t("confirm")}
        </label>
        <PasswordInput
          id="password-settings-2"
          required
          dir="ltr"
          minLength={10}
          autoComplete="new-password"
          value={again}
          onChange={(e) => setAgain(e.target.value)}
          className={field}
        />
      </div>
      {error && (
        <p role="alert" className="rounded-control bg-red-bg px-3 py-2 text-[14px] text-red-text">
          {error}
        </p>
      )}
      {saved && (
        <p role="status" className="rounded-control bg-wa-bg px-3 py-2 text-[14px] text-wa-text">
          {t("saved")}
        </p>
      )}
      <button
        type="submit"
        disabled={pending}
        className="h-11 w-fit rounded-button bg-brand px-5 text-[15px] font-medium text-white transition-colors hover:bg-brand-hover disabled:opacity-60"
      >
        {pending ? t("saving") : t("submit")}
      </button>
    </form>
  );
}
