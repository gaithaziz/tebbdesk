"use client";

import { PLAN_KEYS } from "@/features/subscription/catalog";
import { PlanCard } from "@/features/subscription/plan-card";
import { useLocale, useTranslations } from "next-intl";
import { useState, useTransition, type ReactNode } from "react";
import { PACK_KEYS, getPack } from "@/features/packs";
import { useRouter } from "@/i18n/navigation";
import {
  changeEmailAction,
  createClinicAction,
  endSupportAction,
  oneTimePasswordAction,
  recordPaymentAction,
  removeWhatsAppKeyAction,
  saveWhatsAppKeyAction,
  setWhatsAppModeAction,
  setContactAction,
  resetTwoFactorAction,
  setLimitsAction,
  setStatusAction,
  resumeClinicAction,
  startSupportAction,
  supportLinkAction,
} from "./actions";

const input = "w-full rounded-button border border-line-strong bg-surface px-3 py-2 focus:border-brand";
const primary =
  "rounded-button bg-brand px-4 py-2 font-medium text-white hover:bg-brand-hover disabled:opacity-50";
const secondary = "rounded-button border border-line-strong px-4 py-2 font-medium hover:bg-surface-2";

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-[14px] font-medium">{label}</span>
      {children}
      {hint && <span className="text-[13px] text-muted">{hint}</span>}
    </label>
  );
}

function Err({ message }: { message: string | null }) {
  return message ? (
    <p role="alert" className="text-[14px] text-red-text-2">
      {message}
    </p>
  ) : null;
}

/** Runs an action, refreshes the page on success, otherwise shows its translated error. */
function useRun() {
  const t = useTranslations("Admin.errors");
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  function run<R extends { ok: boolean }>(
    fn: () => Promise<R | { ok: false; error: string }>,
    onOk?: (res: R) => void,
  ) {
    setError(null);
    start(async () => {
      const res = await fn();
      if (res.ok) {
        onOk?.(res as R);
        router.refresh();
      } else {
        const code = "error" in res ? res.error : "unknown";
        setError(t.has(code) ? t(code) : t("unknown"));
      }
    });
  }
  return { run, pending, error, setError };
}

/** Shown once: the one-time password can't be read again. */
export function OneTimePassword({ email, password }: { email: string; password: string }) {
  const t = useTranslations("Admin.otp");
  return (
    <div className="rounded-card border border-amber-line bg-amber-bg p-4">
      <p className="font-medium">{t("title")}</p>
      <p className="mt-1 text-[14px] text-muted">{t("body")}</p>
      <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-[15px]">
        <dt className="text-muted">{t("email")}</dt>
        <dd dir="ltr" className="text-start">
          {email}
        </dd>
        <dt className="text-muted">{t("password")}</dt>
        <dd dir="ltr" className="num select-all text-start font-mono text-[17px] font-semibold">
          {password}
        </dd>
      </dl>
    </div>
  );
}

export function NewClinicForm({ baseDomain }: { baseDomain: string }) {
  const t = useTranslations("Admin.create");
  const planName = useTranslations("Plans.names");
  const tp = useTranslations("Packs");
  const { run, pending, error } = useRun();
  const [done, setDone] = useState<{ clinicId: string; ownerEmail: string; password: string | null } | null>(
    null,
  );
  const router = useRouter();
  const [f, setF] = useState({
    slug: "",
    nameAr: "",
    nameEn: "",
    specialtyPack: "general",
    plan: "basic",
    branchName: "",
    ownerName: "",
    ownerEmail: "",
    contactPhone: "",
    isPractitioner: true,
  });
  const set = (k: keyof typeof f, v: string | boolean) => setF((p) => ({ ...p, [k]: v }));

  if (done) {
    return (
      <div className="flex flex-col gap-4">
        <p className="font-medium text-good-text">{t("created")}</p>
        {done.password ? (
          <OneTimePassword email={done.ownerEmail} password={done.password} />
        ) : (
          <p className="text-muted">{t("existingOwner", { email: done.ownerEmail })}</p>
        )}
        <div>
          <button type="button" className={primary} onClick={() => router.push(`/clinics/${done.clinicId}`)}>
            {t("open")}
          </button>
        </div>
      </div>
    );
  }
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        run(
          () =>
            createClinicAction({
              slug: f.slug,
              nameAr: f.nameAr,
              nameEn: f.nameEn || null,
              specialtyPack: f.specialtyPack,
              plan: f.plan,
              branchName: f.branchName || f.nameAr,
              contactPhone: f.contactPhone || null,
              owner: { name: f.ownerName, email: f.ownerEmail, isPractitioner: f.isPractitioner },
            }),
          (res) => {
            if ("clinicId" in res)
              setDone({
                clinicId: res.clinicId as string,
                ownerEmail: res.ownerEmail as string,
                password: res.oneTimePassword as string | null,
              });
          },
        );
      }}
    >
      <fieldset className="grid gap-4 sm:grid-cols-2">
        <legend className="mb-2 font-semibold">{t("clinic")}</legend>
        <Field label={t("nameAr")}>
          <input
            required
            value={f.nameAr}
            onChange={(e) => set("nameAr", e.target.value)}
            className={input}
          />
        </Field>
        <Field label={t("nameEn")}>
          <input
            dir="ltr"
            value={f.nameEn}
            onChange={(e) => set("nameEn", e.target.value)}
            className={input}
          />
        </Field>
        <Field label={t("slug")} hint={t("slugHint")}>
          <input
            required
            dir="ltr"
            value={f.slug}
            onChange={(e) => set("slug", e.target.value.toLowerCase())}
            className={input}
          />
        </Field>
        <Field label={t("branch")} hint={t("branchHint")}>
          <input value={f.branchName} onChange={(e) => set("branchName", e.target.value)} className={input} />
        </Field>
        <Field label={t("pack")}>
          <select
            value={f.specialtyPack}
            onChange={(e) => set("specialtyPack", e.target.value)}
            className={input}
          >
            {PACK_KEYS.map((p) => (
              <option key={p} value={p}>
                {tp(`names.${p}`)}
                {getPack(p).status === "draft" ? ` · ${tp("draftShort")}` : ""}
              </option>
            ))}
          </select>
        </Field>
      </fieldset>
      <fieldset className="border-t border-line-soft pt-4">
        <legend className="mb-3 text-[15px] font-semibold">{t("plan")}</legend>
        <div className="grid gap-3 md:grid-cols-3">
          {PLAN_KEYS.map((p) => (
            <label
              key={p}
              className={`cursor-pointer rounded-card border bg-surface p-4 transition-colors has-[input:focus-visible]:outline-2 has-[input:focus-visible]:outline-offset-2 has-[input:focus-visible]:outline-brand ${
                f.plan === p
                  ? "border-ink shadow-[inset_0_0_0_1px_var(--ink)]"
                  : "border-line hover:border-line-strong"
              }`}
            >
              <input
                type="radio"
                name="plan"
                value={p}
                checked={f.plan === p}
                onChange={() => set("plan", p)}
                className="sr-only"
              />
              <PlanCard plan={p} compact />
            </label>
          ))}
        </div>
        <details>
          <summary className="cursor-pointer py-3">{t("compare")}</summary>
          <div className="grid gap-4 md:grid-cols-3">
            {PLAN_KEYS.map((p) => (
              <PlanCard key={p} plan={p} />
            ))}
          </div>
        </details>
      </fieldset>
      <fieldset className="grid gap-4 border-t border-line-soft pt-4 sm:grid-cols-2">
        <legend className="mb-2 text-[15px] font-semibold">{t("owner")}</legend>
        <Field label={t("ownerName")}>
          <input
            required
            value={f.ownerName}
            onChange={(e) => set("ownerName", e.target.value)}
            className={input}
          />
        </Field>
        <Field label={t("ownerEmail")}>
          <input
            required
            type="email"
            dir="ltr"
            value={f.ownerEmail}
            onChange={(e) => set("ownerEmail", e.target.value)}
            className={input}
          />
        </Field>
        <Field label={t("contactPhone")} hint={t("contactPhoneHint")}>
          <input
            type="tel"
            dir="ltr"
            value={f.contactPhone}
            onChange={(e) => set("contactPhone", e.target.value)}
            className={input}
          />
        </Field>
        <label className="flex items-center gap-2 sm:col-span-2">
          <input
            type="checkbox"
            checked={f.isPractitioner}
            onChange={(e) => set("isPractitioner", e.target.checked)}
          />
          <span>{t("ownerPractitioner")}</span>
        </label>
      </fieldset>
      <Err message={error} />
      <div>
        {f.slug && (
          <p className="break-words rounded-card border border-line p-3">
            {f.nameAr} ·{" "}
            <bdi dir="ltr">
              {f.slug}.{baseDomain}
            </bdi>{" "}
            · {planName(f.plan)} · <bdi>{f.ownerEmail}</bdi>
          </p>
        )}
        <button type="submit" disabled={pending} className={primary}>
          {t("submit")}
        </button>
      </div>
    </form>
  );
}

export function LimitsForm({
  clinicId,
  plan,
  extraPractitioners,
  extraBranches,
  storageLimitGb,
}: {
  clinicId: string;
  plan: string;
  extraPractitioners: number;
  extraBranches: number;
  storageLimitGb: number | null;
}) {
  const t = useTranslations("Admin.limits");
  const tc = useTranslations("Admin.create");
  const { run, pending, error } = useRun();
  const [p, setP] = useState(plan);
  const [extra, setExtra] = useState(String(extraPractitioners));
  const [branchesExtra, setBranchesExtra] = useState(String(extraBranches));
  const [gb, setGb] = useState(storageLimitGb ? String(storageLimitGb) : "");
  return (
    <form
      className="flex flex-col gap-3 p-5"
      onSubmit={(e) => {
        e.preventDefault();
        run(() =>
          setLimitsAction({
            clinicId,
            plan: p,
            extraPractitioners: Number(extra || 0),
            extraBranches: Number(branchesExtra || 0),
            storageLimitGb: gb.trim() ? Number(gb) : null,
          }),
        );
      }}
    >
      <Field label={tc("plan")}>
        <select value={p} onChange={(e) => setP(e.target.value)} className={input}>
          {["basic", "pro", "custom"].map((x) => (
            <option key={x} value={x}>
              {tc(`plans.${x}`)}
            </option>
          ))}
        </select>
      </Field>
      <Field label={t("extra")}>
        <input
          type="number"
          min={0}
          value={extra}
          onChange={(e) => setExtra(e.target.value)}
          className={input}
        />
      </Field>
      <Field label={t("extraBranches")}>
        <input
          type="number"
          min={0}
          value={branchesExtra}
          onChange={(e) => setBranchesExtra(e.target.value)}
          className={input}
        />
      </Field>
      <Field label={t("storage")} hint={t("storageHint")}>
        <input type="number" min={1} value={gb} onChange={(e) => setGb(e.target.value)} className={input} />
      </Field>
      <Err message={error} />
      <div>
        <button type="submit" disabled={pending} className={secondary}>
          {t("save")}
        </button>
      </div>
    </form>
  );
}

export function PaymentForm({
  clinicId,
  suggestions,
  renewals,
}: {
  clinicId: string;
  renewals: Record<number, string>;
  suggestions: Record<number, string>;
}) {
  const t = useTranslations("Admin.payment");
  const { run, pending, error } = useRun();
  const [months, setMonths] = useState(1);
  const [amount, setAmount] = useState(suggestions[1] ?? "");
  const [method, setMethod] = useState("cliq");
  const [note, setNote] = useState("");
  return (
    <form
      className="flex flex-col gap-3 p-5"
      onSubmit={(e) => {
        e.preventDefault();
        run(
          () => recordPaymentAction({ clinicId, amount, method, months, note: note || null }),
          () => setNote(""),
        );
      }}
    >
      <div className="grid grid-cols-2 gap-3">
        <Field label={t("months")}>
          <select
            value={months}
            onChange={(e) => {
              const m = Number(e.target.value);
              setMonths(m);
              if (suggestions[m]) setAmount(suggestions[m]);
            }}
            className={input}
          >
            {[1, 3, 6, 12].map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        </Field>
        <p aria-live="polite">
          {t("renewal")} · {renewals[months]}
        </p>
        <Field label={t("amount")}>
          <input
            required
            inputMode="decimal"
            dir="ltr"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            className={input}
          />
        </Field>
      </div>
      <Field label={t("method")}>
        <select value={method} onChange={(e) => setMethod(e.target.value)} className={input}>
          {["cliq", "bank", "cash"].map((m) => (
            <option key={m} value={m}>
              {t(`methods.${m}`)}
            </option>
          ))}
        </select>
      </Field>
      <Field label={t("note")}>
        <input value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} className={input} />
      </Field>
      <Err message={error} />
      <div>
        <button type="submit" disabled={pending} className={primary}>
          {t("submit")}
        </button>
      </div>
    </form>
  );
}

/** A reason-required action: opens a small form, runs, refreshes. Used for status, support and 2FA reset. */
function ReasonForm({
  trigger,
  title,
  confirm,
  extra,
  onSubmit,
  danger,
}: {
  trigger: string;
  title: string;
  confirm: string;
  extra?: ReactNode;
  onSubmit: (reason: string) => Promise<{ ok: boolean; error?: string }>;
  danger?: boolean;
}) {
  const t = useTranslations("Admin");
  const { run, pending, error } = useRun();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  if (!open)
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={`text-[14px] hover:underline ${danger ? "text-red-text-2" : "text-brand"}`}
      >
        {trigger}
      </button>
    );
  return (
    <form
      className="flex flex-col gap-2 rounded-card border border-line p-3"
      onSubmit={(e) => {
        e.preventDefault();
        run(
          () => onSubmit(reason),
          () => setOpen(false),
        );
      }}
    >
      <p className="text-[14px] font-medium">{title}</p>
      {extra}
      <input
        required
        value={reason}
        maxLength={300}
        onChange={(e) => setReason(e.target.value)}
        aria-label={t("reason")}
        placeholder={t("reason")}
        className={input}
      />
      <Err message={error} />
      <div className="flex gap-2">
        <button
          type="submit"
          disabled={pending || !reason.trim()}
          className={
            danger
              ? "rounded-button bg-red-fill px-3 py-2 text-[14px] font-medium text-white disabled:opacity-50"
              : primary
          }
        >
          {confirm}
        </button>
        <button type="button" onClick={() => setOpen(false)} className={secondary}>
          {t("cancel")}
        </button>
      </div>
    </form>
  );
}

/**
 * The everyday lifecycle buttons: pause (suspend sign-in and online booking), resume, archive. Nothing is ever
 * deleted: medical and financial records stay (docs/DOMAIN.md › Clinic lifecycle). Each needs a reason, audited.
 */
export function LifecycleControls({ clinicId, status }: { clinicId: string; status: string }) {
  const t = useTranslations("Admin.lifecycle");
  const paused = status === "suspended" || status === "archived";
  return (
    <div className="flex flex-col gap-3">
      <p className="text-[14px] text-muted">{t(`now.${paused ? status : "open"}`)}</p>
      <div className="flex flex-wrap items-start gap-x-5 gap-y-2">
        {paused ? (
          <ReasonForm
            trigger={t("resume")}
            title={t("resumeTitle")}
            confirm={t("resume")}
            onSubmit={(reason) => resumeClinicAction({ clinicId, reason })}
          />
        ) : (
          <ReasonForm
            danger
            trigger={t("pause")}
            title={t("pauseTitle")}
            confirm={t("pause")}
            onSubmit={(reason) => setStatusAction({ clinicId, status: "suspended", reason })}
          />
        )}
        {status !== "archived" && (
          <ReasonForm
            danger
            trigger={t("archive")}
            title={t("archiveTitle")}
            confirm={t("archive")}
            onSubmit={(reason) => setStatusAction({ clinicId, status: "archived", reason })}
          />
        )}
      </div>
    </div>
  );
}

export function StatusForm({ clinicId, status }: { clinicId: string; status: string }) {
  const t = useTranslations("Admin");
  const [next, setNext] = useState(status);
  return (
    <ReasonForm
      trigger={t("status.change")}
      title={t("status.change")}
      confirm={t("status.confirm")}
      extra={
        <>
          <p aria-live="polite">
            {t(`status.${status}`)} → {t(`status.${next}`)}
          </p>
          <select
            aria-label={t("status.change")}
            value={next}
            onChange={(e) => setNext(e.target.value)}
            className={input}
          >
            {status === "trial" && (
              <option value="trial" disabled>
                {t("status.trial")}
              </option>
            )}{" "}
            {["active", "past_due", "read_only", "suspended", "archived"].map((s) => (
              <option key={s} value={s}>
                {t(`status.${s}`)}
              </option>
            ))}
          </select>
        </>
      }
      onSubmit={(reason) => setStatusAction({ clinicId, status: next, reason })}
    />
  );
}

export function SupportControls({ clinicId, active }: { clinicId: string; active: boolean }) {
  const t = useTranslations("Admin.support");
  const { run, pending } = useRun();
  const [mode, setMode] = useState<"view" | "edit">("view");
  if (active)
    return (
      <button
        type="button"
        disabled={pending}
        onClick={() => run(() => endSupportAction(clinicId))}
        className={secondary}
      >
        {t("end")}
      </button>
    );
  return (
    <ReasonForm
      trigger={t("start")}
      title={t("startTitle")}
      confirm={t("startConfirm")}
      extra={
        <fieldset className="flex flex-col gap-1.5">
          <legend className="mb-1 text-[13px] text-muted">{t("mode")}</legend>
          {(["view", "edit"] as const).map((m) => (
            <label key={m} className="flex items-start gap-2 text-[14px]">
              <input
                type="radio"
                name={`support-mode-${clinicId}`}
                value={m}
                checked={mode === m}
                onChange={() => setMode(m)}
                className="mt-1"
              />
              <span>
                <span className="font-medium">{t(`modes.${m}`)}</span>
                <span className="block text-[13px] text-muted">{t(`modeHints.${m}`)}</span>
              </span>
            </label>
          ))}
        </fieldset>
      }
      onSubmit={(reason) => startSupportAction({ clinicId, reason, mode })}
    />
  );
}

/**
 * Opens the clinic in a new tab, signed in under the open support grant (no password). The tab is opened before the
 * ticket is fetched so the browser doesn't block it, and cut off from this page (no `opener`) before it navigates.
 */
export function OpenClinicButton({ clinicId }: { clinicId: string }) {
  const locale = useLocale();
  const t = useTranslations("Admin.support");
  const te = useTranslations("Admin.errors");
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="flex flex-col items-start gap-1">
      <button
        type="button"
        disabled={pending}
        className="text-[14px] font-medium text-brand hover:underline disabled:opacity-50"
        onClick={() => {
          setError(null);
          const tab = window.open("about:blank", "_blank");
          if (tab) tab.opener = null;
          start(async () => {
            const res = await supportLinkAction(clinicId);
            if (res.ok && "url" in res) {
              const target = new URL(res.url);
              if (locale === "en") target.pathname = "/en/support/enter";
              if (tab) tab.location.replace(target.href);
              else window.location.assign(target.href);
            } else {
              tab?.close();
              const code = res.ok ? "unknown" : res.error;
              setError(te.has(code) ? te(code) : te("unknown"));
            }
          });
        }}
      >
        {t("open")}
      </button>
      <Err message={error} />
    </div>
  );
}

/**
 * Changes a person's login email. In a clinic's team list the current address is known; on the console's settings page
 * it is typed, which reaches any account, including a platform admin's.
 */
export function ChangeEmailForm({ currentEmail }: { currentEmail?: string }) {
  const t = useTranslations("Admin.email");
  const ta = useTranslations("Admin");
  const { run, pending, error, setError } = useRun();
  const [open, setOpen] = useState(!currentEmail);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [done, setDone] = useState<string | null>(null);
  const close = () => {
    setOpen(false);
    setTo("");
    setError(null);
  };
  return (
    <>
      {!open && (
        <button
          type="button"
          onClick={() => {
            setDone(null);
            setOpen(true);
          }}
          className="text-[14px] text-brand hover:underline"
        >
          {t("trigger")}
        </button>
      )}
      {open && (
        <form
          className="flex w-full max-w-md flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            setDone(null);
            run(
              () => changeEmailAction({ currentEmail: currentEmail ?? from, newEmail: to }),
              (res) => {
                setDone((res as unknown as { email: string }).email);
                setFrom("");
                setTo("");
                if (currentEmail) setOpen(false);
              },
            );
          }}
        >
          {!currentEmail && (
            <Field label={t("current")}>
              <input
                required
                type="email"
                dir="ltr"
                autoComplete="off"
                value={from}
                onChange={(e) => setFrom(e.target.value)}
                className={input}
              />
            </Field>
          )}
          <Field label={t("new")} hint={t("hint")}>
            <input
              required
              type="email"
              dir="ltr"
              autoComplete="off"
              value={to}
              onChange={(e) => setTo(e.target.value)}
              className={input}
            />
          </Field>
          <Err message={error} />
          <div className="flex gap-2">
            <button type="submit" disabled={pending} className={primary}>
              {t("confirm")}
            </button>
            {currentEmail && (
              <button type="button" onClick={close} className={secondary}>
                {ta("cancel")}
              </button>
            )}
          </div>
        </form>
      )}
      {done && (
        <p role="status" className="text-[14px] text-good-text">
          {t.rich("done", { email: () => <bdi dir="ltr">{done}</bdi> })}
        </p>
      )}
    </>
  );
}

export function MemberActions({
  clinicId,
  userId,
  email,
}: {
  clinicId: string;
  userId: string;
  email: string;
}) {
  const t = useTranslations("Admin.member");
  const { run, pending, error } = useRun();
  const [password, setPassword] = useState<string | null>(null);
  return (
    <div className="flex flex-col items-start gap-2">
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        <ReasonForm
          trigger={t("resetTwoFactor")}
          title={t("resetTwoFactorTitle")}
          confirm={t("resetTwoFactorConfirm")}
          danger
          onSubmit={(reason) => resetTwoFactorAction({ clinicId, userId, reason })}
        />
        <button
          type="button"
          disabled={pending}
          className="text-[14px] text-brand hover:underline"
          onClick={() =>
            run(
              () => oneTimePasswordAction({ clinicId, userId }),
              (res) => setPassword((res as unknown as { password: string }).password),
            )
          }
        >
          {t("newPassword")}
        </button>
        <ChangeEmailForm currentEmail={email} />
      </div>
      <Err message={error} />
      {password && <OneTimePassword email={email} password={password} />}
    </div>
  );
}

/** The clinic's contact phone for TebbDesk; empty clears it. */
export function ContactForm({ clinicId, contactPhone }: { clinicId: string; contactPhone: string | null }) {
  const t = useTranslations("Admin.contact");
  const { run, pending, error } = useRun();
  const [phone, setPhone] = useState(contactPhone ?? "");
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        run(() => setContactAction({ clinicId, contactPhone: phone }));
      }}
    >
      <Field label={t("phone")}>
        <input
          type="tel"
          dir="ltr"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          className={input}
        />
      </Field>
      <Err message={error} />
      <div>
        <button type="submit" disabled={pending} className={secondary}>
          {t("save")}
        </button>
      </div>
    </form>
  );
}

/**
 * One clinic's automatic WhatsApp: on or off, and its provider key (typed here, never shown again). The first time,
 * one button saves the key and turns it on.
 */
export function WhatsAppControls({
  clinicId,
  mode,
  hasKey,
  keyHint,
  provider,
  fakeAllowed,
}: {
  clinicId: string;
  mode: "manual" | "automatic";
  hasKey: boolean;
  keyHint: string | null;
  provider: "mersal" | "fake" | null;
  fakeAllowed: boolean;
}) {
  const t = useTranslations("Admin.whatsapp");
  const { run, pending, error } = useRun();
  const [key, setKey] = useState("");
  const [prov, setProv] = useState<"mersal" | "fake">(provider ?? "mersal");
  const [editing, setEditing] = useState(false);
  const on = mode === "automatic";
  // With no key yet, the switch opens the key box; saving the key is what turns sending on.
  const [adding, setAdding] = useState(false);
  // With no key yet the switch already shows as on, and the line beside it asks for the key.
  const waiting = !on && !hasKey && adding;
  const checked = on || waiting;
  const flip = () => {
    if (!hasKey) return setAdding(!adding);
    run(() => setWhatsAppModeAction({ clinicId, mode: on ? "manual" : "automatic" }));
  };
  const done = () => {
    setKey("");
    setEditing(false);
    setAdding(false);
  };
  // Saves the typed key; the first time it also turns automatic sending on.
  const save = async () => {
    const saved = await saveWhatsAppKeyAction({ clinicId, apiKey: key, provider: prov });
    if (!saved.ok || hasKey) return saved;
    return setWhatsAppModeAction({ clinicId, mode: "automatic" });
  };
  const showForm = hasKey ? editing : adding;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-3">
        <span className="text-[15px] font-medium">{on ? t("on") : waiting ? t("needKey") : t("off")}</span>
        <button
          type="button"
          role="switch"
          aria-checked={checked}
          aria-label={t("title")}
          disabled={pending}
          onClick={flip}
          className={`flex h-7 w-12 shrink-0 items-center rounded-full p-0.5 transition-colors disabled:opacity-50 ${
            checked ? "justify-end bg-good-text" : "justify-start bg-line-strong"
          }`}
        >
          <span aria-hidden className={`size-6 rounded-full shadow ${checked ? "bg-surface" : "bg-white"}`} />
        </button>
      </div>
      {showForm && (
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            run(save, done);
          }}
        >
          {fakeAllowed && (
            <Field label={t("provider")}>
              <select
                value={prov}
                onChange={(e) => setProv(e.target.value as "mersal" | "fake")}
                className={input}
              >
                <option value="mersal">Mersal</option>
                <option value="fake">{t("fake")}</option>
              </select>
            </Field>
          )}
          <Field label={t("key")}>
            <input
              type="password"
              dir="ltr"
              autoComplete="off"
              value={key}
              onChange={(e) => setKey(e.target.value)}
              className={input}
            />
          </Field>
          <button type="submit" disabled={pending || key.trim().length < 8} className={primary}>
            {hasKey ? t("saveKey") : t("turnOn")}
          </button>
        </form>
      )}
      <Err message={error} />
      {hasKey && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-[13px] text-muted">
          <span>{t("keySaved", { hint: keyHint ?? "" })}</span>
          <span className="flex gap-3">
            <button type="button" className="underline" onClick={() => setEditing(!editing)}>
              {editing ? t("cancel") : t("changeKey")}
            </button>
            {editing && (
              <button
                type="button"
                disabled={pending}
                className="underline"
                onClick={() => run(() => removeWhatsAppKeyAction(clinicId), done)}
              >
                {t("removeKey")}
              </button>
            )}
          </span>
        </div>
      )}
    </div>
  );
}

/** Copies a template's name or text, to paste into the clinic's Mersal account. */
export function CopyButton({ value, label }: { value: string; label: string }) {
  const t = useTranslations("Admin.whatsapp.templates");
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="shrink-0 rounded-button border border-line-strong px-3 py-1 text-[13px] font-medium hover:bg-surface-2"
      aria-label={label}
      onClick={async () => {
        await navigator.clipboard.writeText(value);
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      }}
    >
      {copied ? t("copied") : t("copy")}
    </button>
  );
}
