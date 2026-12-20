"use client";

import { PasswordInput } from "@/components/ui/password-input";
import { useLocale, useTranslations } from "next-intl";
import { useState, type FormEvent } from "react";
import { Link, getPathname } from "@/i18n/navigation";
import { authClient } from "@/lib/auth-client";
import { savedLocaleAction } from "./locale-actions";

type ErrorKey = "invalid" | "invalidCode" | "rateLimited" | "unknown";
type Step = "password" | "code" | "backup";

const inputClass =
  "h-12 w-full rounded-button border border-line-strong bg-surface px-3.5 text-start text-[16px] outline-none transition-colors hover:border-faint focus:border-brand focus:ring-4 focus:ring-brand/10";
const buttonClass =
  "h-12 w-full rounded-button bg-brand px-4 text-[16px] font-medium text-white transition-colors hover:bg-brand-hover disabled:opacity-70";

function errorFor(status: number | undefined, wrong: ErrorKey): ErrorKey {
  if (status === 429 || status === 423) return "rateLimited";
  if (status === 401 || status === 400) return wrong;
  return "unknown";
}

/**
 * Sign-in in two steps when the account has two-factor on:
 * 1. email + password (POST /api/auth/sign-in/email, rate-limited)
 * 2. 6-digit authenticator code, or a one-time emergency code, with "remember this computer".
 */
export function LoginForm({
  allowTrustDevice = true,
  emailReset = false,
}: { allowTrustDevice?: boolean; emailReset?: boolean } = {}) {
  const t = useTranslations("Login");
  const locale = useLocale();
  const [step, setStep] = useState<Step>("password");
  const [error, setError] = useState<ErrorKey | null>(null);
  const [pending, setPending] = useState(false);

  // Full load so the typed password and codes don't stay in memory in a hidden page.
  // Opens in the language the person last chose, if they ever did.
  async function done() {
    const saved = await savedLocaleAction().catch(() => null);
    window.location.replace(getPathname({ href: "/", locale: saved ?? locale }));
  }

  async function onPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setPending(true);
    setError(null);
    const { data, error: authError } = await authClient.signIn.email({
      email: String(form.get("email") ?? "")
        .trim()
        .toLowerCase(),
      password: String(form.get("password") ?? ""),
    });
    setPending(false);
    if (authError) return setError(errorFor(authError.status, "invalid"));
    if (data && "twoFactorRedirect" in data && data.twoFactorRedirect) return setStep("code");
    await done();
  }

  async function onCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const code = String(form.get("code") ?? "").replace(/\s/g, "");
    const trustDevice = form.get("trust") === "on";
    setPending(true);
    setError(null);
    const { error: authError } =
      step === "code"
        ? await authClient.twoFactor.verifyTotp({ code, trustDevice })
        : await authClient.twoFactor.verifyBackupCode({ code, trustDevice });
    setPending(false);
    if (authError) return setError(errorFor(authError.status, "invalidCode"));
    await done();
  }

  const errorBox = error && (
    <p role="alert" className="rounded-control bg-red-bg px-3 py-2 text-[14px] text-red-text">
      {t(`errors.${error}`)}
    </p>
  );

  if (step !== "password") {
    const isBackup = step === "backup";
    return (
      <form key={step} onSubmit={onCode} className="flex flex-col gap-4" noValidate>
        <div>
          <h2 className="text-[16px] font-semibold">{t(isBackup ? "backupTitle" : "codeTitle")}</h2>
          <p className="text-[14px] text-muted">{t(isBackup ? "backupHelp" : "codeHelp")}</p>
        </div>
        <label className="flex flex-col gap-1.5">
          <span className="sr-only">{t(isBackup ? "backupTitle" : "codeTitle")}</span>
          <input
            name="code"
            required
            autoFocus
            dir="ltr"
            autoComplete="one-time-code"
            inputMode={isBackup ? "text" : "numeric"}
            maxLength={isBackup ? 24 : 6}
            pattern={isBackup ? undefined : "[0-9]{6}"}
            placeholder={isBackup ? "XXXXX-XXXXX" : "••••••"}
            className={`${inputClass} num text-center text-xl tracking-[0.4em]`}
          />
        </label>
        {/* Super-admins always enter a code: no "remember this computer" (ARCHITECTURE › Auth). */}
        {allowTrustDevice && (
          <label className="flex items-start gap-2 text-[14px]">
            <input type="checkbox" name="trust" className="mt-0.5 size-4 accent-[var(--brand)]" />
            <span>
              {t("trustDevice")}
              <span className="block text-muted">{t("trustDeviceHint")}</span>
            </span>
          </label>
        )}
        {errorBox}
        <button type="submit" disabled={pending} className={buttonClass}>
          {pending ? t("signingIn") : t("submit")}
        </button>
        <button
          type="button"
          onClick={() => {
            setError(null);
            setStep(isBackup ? "code" : "backup");
          }}
          className="text-start text-[14px] font-medium text-brand"
        >
          {t(isBackup ? "useApp" : "useBackup")}
        </button>
      </form>
    );
  }

  return (
    <form onSubmit={onPassword} className="flex flex-col gap-5" noValidate>
      <label className="flex flex-col gap-1.5">
        <span className="text-[14px] font-medium text-ink-2">{t("email")}</span>
        <input name="email" type="email" autoComplete="username" required dir="ltr" className={inputClass} />
      </label>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="login-1" className="text-[14px] font-medium text-ink-2">
          {t("password")}
        </label>
        <PasswordInput
          id="login-1"
          name="password"
          autoComplete="current-password"
          required
          dir="ltr"
          className={inputClass}
        />
      </div>
      {errorBox}
      <button type="submit" disabled={pending} className={`${buttonClass} mt-2`}>
        {pending ? t("signingIn") : t("submit")}
      </button>
      {/* Clinic staff ask their owner; platform admins have no one above them to ask. */}
      {allowTrustDevice &&
        (emailReset ? (
          <Link href="/forgot-password" className="text-[14px] font-medium text-brand hover:underline">
            {t("forgotLink")}
          </Link>
        ) : (
          <p className="text-[14px] text-muted">{t("forgot")}</p>
        ))}
    </form>
  );
}
