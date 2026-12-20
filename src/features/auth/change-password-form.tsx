"use client";

import { PasswordInput } from "@/components/ui/password-input";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { useRouter } from "@/i18n/navigation";
import { changeOneTimePasswordAction } from "./password-actions";

/** The first sign-in with a one-time password: choose your own before anything else. */
export function ChangePasswordForm() {
  const t = useTranslations("Password");
  const router = useRouter();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const field = "w-full rounded-button border border-line-strong bg-surface px-3 py-2 focus:border-brand";
  return (
    <form
      className="mt-5 flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        start(async () => {
          const res = await changeOneTimePasswordAction({ current, next });
          if (res.ok) router.replace("/");
          else setError(t(`errors.${res.error}`));
        });
      }}
    >
      <div className="flex flex-col gap-1">
        <label htmlFor="change-password-1" className="text-[14px] font-medium">
          {t("current")}
        </label>
        <PasswordInput
          id="change-password-1"
          required
          dir="ltr"
          autoComplete="current-password"
          value={current}
          onChange={(e) => setCurrent(e.target.value)}
          className={field}
        />
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor="change-password-2" className="text-[14px] font-medium">
          {t("next")}
        </label>
        <PasswordInput
          id="change-password-2"
          aria-describedby="change-password-2-hint"
          required
          dir="ltr"
          minLength={10}
          autoComplete="new-password"
          value={next}
          onChange={(e) => setNext(e.target.value)}
          className={field}
        />
        <span id="change-password-2-hint" className="text-[13px] text-muted">
          {t("hint")}
        </span>
      </div>
      {error && (
        <p role="alert" className="text-[14px] text-red-text-2">
          {error}
        </p>
      )}
      <button
        type="submit"
        disabled={pending}
        className="rounded-button bg-brand px-4 py-2 font-medium text-white hover:bg-brand-hover disabled:opacity-50"
      >
        {t("submit")}
      </button>
    </form>
  );
}
