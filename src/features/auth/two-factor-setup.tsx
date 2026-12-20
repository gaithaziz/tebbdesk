"use client";

import { PasswordInput } from "@/components/ui/password-input";
import QRCode from "qrcode";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState, type FormEvent } from "react";
import { getPathname } from "@/i18n/navigation";
import { authClient } from "@/lib/auth-client";

type Step = "password" | "scan" | "codes";
type ErrorKey = "wrongPassword" | "invalidCode" | "rateLimited" | "unknown";

const inputClass = "rounded-button border border-line-strong px-3 py-2.5 text-start focus:border-brand";
const primary =
  "rounded-button bg-brand px-4 py-2.5 font-medium text-white hover:bg-brand-hover disabled:opacity-70";

/** The secret from an otpauth:// URI, grouped in fours for typing by hand. */
function manualKey(uri: string): string {
  const secret = new URL(uri).searchParams.get("secret") ?? "";
  return secret.replace(/(.{4})/g, "$1 ").trim();
}

function Step({ n, title, children }: { n: string; title: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-3">
      <span className="num inline-flex size-6 flex-none items-center justify-center rounded-full border-[1.5px] border-ink text-[13px]">
        {n}
      </span>
      <div className="min-w-0 flex-1">
        <h2 className="font-medium">{title}</h2>
        {children}
      </div>
    </div>
  );
}

/** One-time setup: password → scan QR + confirm code → save emergency codes. */
export function TwoFactorSetup() {
  const t = useTranslations("Security");
  const locale = useLocale();
  const [step, setStep] = useState<Step>("password");
  const [uri, setUri] = useState("");
  const [qr, setQr] = useState("");
  const [codes, setCodes] = useState<string[]>([]);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<ErrorKey | null>(null);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    if (!uri) return;
    QRCode.toString(uri, { type: "svg", margin: 1, width: 168 }).then(setQr);
  }, [uri]);

  async function onPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const password = String(new FormData(event.currentTarget).get("password") ?? "");
    setPending(true);
    setError(null);
    const { data, error: authError } = await authClient.twoFactor.enable({ password });
    setPending(false);
    if (authError || !data || !("totpURI" in data)) {
      return setError(authError?.status === 429 ? "rateLimited" : authError ? "wrongPassword" : "unknown");
    }
    setUri(data.totpURI);
    setCodes(data.backupCodes);
    setStep("scan");
  }

  async function onCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const code = String(new FormData(event.currentTarget).get("code") ?? "").replace(/\s/g, "");
    setPending(true);
    setError(null);
    const { error: authError } = await authClient.twoFactor.verifyTotp({ code });
    setPending(false);
    if (authError) return setError(authError.status === 429 ? "rateLimited" : "invalidCode");
    setStep("codes");
  }

  function downloadCodes() {
    const blob = new Blob([`${t("fileHeader")}\n\n${codes.join("\n")}\n`], { type: "text/plain" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = "tebbdesk-backup-codes.txt";
    link.click();
    URL.revokeObjectURL(link.href);
  }

  const errorBox = error && (
    <p role="alert" className="rounded-control bg-red-bg px-3 py-2 text-[14px] text-red-text">
      {t(`errors.${error}`)}
    </p>
  );

  if (step === "password") {
    return (
      <form onSubmit={onPassword} className="flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="two-factor-1" className="text-[14px] text-muted">
            {t("confirmPassword")}
          </label>
          <PasswordInput
            id="two-factor-1"
            name="password"
            autoComplete="current-password"
            required
            autoFocus
            dir="ltr"
            className={inputClass}
          />
        </div>
        {errorBox}
        <button type="submit" disabled={pending} className={primary}>
          {t("start")}
        </button>
      </form>
    );
  }

  if (step === "scan") {
    return (
      <form onSubmit={onCode} className="flex flex-col gap-5">
        <Step n="١" title={t("scanTitle")}>
          <p className="text-[14px] text-muted">{t("scanHelp")}</p>
          <div className="mt-3 flex flex-wrap items-center gap-4">
            <div
              role="img"
              aria-label={t("qrLabel")}
              className="size-[168px] flex-none rounded-control border border-line bg-white"
              dangerouslySetInnerHTML={{ __html: qr }}
            />
            <p className="text-[14px] text-muted">
              {t("manual")}
              <span dir="ltr" className="num mt-1 block break-all text-[14px] text-ink">
                {manualKey(uri)}
              </span>
            </p>
          </div>
        </Step>
        <Step n="٢" title={t("codeTitle")}>
          <input
            name="code"
            required
            autoFocus
            dir="ltr"
            autoComplete="one-time-code"
            inputMode="numeric"
            maxLength={6}
            pattern="[0-9]{6}"
            placeholder="••••••"
            aria-label={t("codeTitle")}
            className={`${inputClass} num mt-2 w-full text-center text-xl tracking-[0.4em]`}
          />
        </Step>
        {errorBox}
        <button type="submit" disabled={pending} className={primary}>
          {t("verify")}
        </button>
      </form>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <Step n="٣" title={t("codesTitle")}>
        <p className="text-[14px] text-muted">{t("codesHelp")}</p>
        <ul
          dir="ltr"
          className="num mt-3 grid grid-cols-2 gap-x-4 gap-y-1 rounded-control bg-surface-2 px-4 py-3 text-[14px]"
        >
          {codes.map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ul>
        <div className="mt-3 flex gap-2">
          <button
            type="button"
            onClick={() => window.print()}
            className="rounded-button border border-line-strong px-3 py-1.5 hover:bg-surface-2"
          >
            {t("print")}
          </button>
          <button
            type="button"
            onClick={downloadCodes}
            className="rounded-button border border-line-strong px-3 py-1.5 hover:bg-surface-2"
          >
            {t("download")}
          </button>
        </div>
      </Step>
      <label className="flex items-center gap-2 text-[14px]">
        <input
          type="checkbox"
          checked={saved}
          onChange={(e) => setSaved(e.target.checked)}
          className="size-4 accent-[var(--brand)]"
        />
        {t("savedConfirm")}
      </label>
      <button
        type="button"
        disabled={!saved}
        // Full load: the emergency codes must not stay in memory in a hidden page.
        onClick={() => window.location.replace(getPathname({ href: "/", locale }))}
        className={primary}
      >
        {t("finish")}
      </button>
    </div>
  );
}
