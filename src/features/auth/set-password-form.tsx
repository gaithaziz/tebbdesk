"use client";

import { PasswordInput } from "@/components/ui/password-input";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { Link } from "@/i18n/navigation";
import { setPasswordAction } from "./account-actions";

const inputClass = "w-full rounded-button border border-line-strong bg-surface px-3 py-2 focus:border-brand";

/** The page behind an invitation or reset link: choose a password, then go to sign in. */
export function SetPasswordForm({ token, kind }: { token: string; kind: "invite" | "reset" }) {
  const t = useTranslations("Auth.setPassword");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [pending, start] = useTransition();
  if (done)
    return (
      <div className="flex flex-col gap-4">
        <h2 className="text-[17px] font-semibold">{t("savedTitle")}</h2>
        <p className="text-ink-2">{t("saved")}</p>
        <Link
          href="/login"
          className="rounded-button bg-brand px-4 py-2.5 text-center font-medium text-white hover:bg-brand-hover"
        >
          {t("signIn")}
        </Link>
      </div>
    );
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        const password = String(data.get("password") ?? "");
        if (password !== String(data.get("confirm") ?? "")) return setError(t("errors.mismatch"));
        setError(null);
        start(async () => {
          const res = await setPasswordAction({ token, password });
          if (res.ok) setDone(true);
          else setError(t.has(`errors.${res.error}`) ? t(`errors.${res.error}`) : t("errors.unknown"));
        });
      }}
    >
      <p className="text-muted">{t(kind === "invite" ? "inviteBody" : "resetBody")}</p>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="set-password-1" className="text-[14px] text-muted">
          {t("password")}
        </label>
        <PasswordInput
          id="set-password-1"
          aria-describedby="set-password-1-hint"
          name="password"
          autoComplete="new-password"
          required
          minLength={10}
          dir="ltr"
          className={inputClass}
        />
        <span id="set-password-1-hint" className="text-[13px] text-muted">
          {t("hint")}
        </span>
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="set-password-2" className="text-[14px] text-muted">
          {t("confirm")}
        </label>
        <PasswordInput
          id="set-password-2"
          name="confirm"
          autoComplete="new-password"
          required
          minLength={10}
          dir="ltr"
          className={inputClass}
        />
      </div>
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
        {pending ? t("saving") : t("submit")}
      </button>
    </form>
  );
}
