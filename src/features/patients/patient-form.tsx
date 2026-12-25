"use client";

import { DateInput } from "@/components/ui/date-input";
import { formatFileNo } from "@/lib/format";
import { useLocale, useTranslations } from "next-intl";
import type { Locale } from "@/i18n/routing";
import { useEffect, useRef, useState, useTransition, type FormEvent } from "react";
import { useRouter } from "@/i18n/navigation";
import { createPatientAction, updatePatientAction, type ActionResult } from "./actions";
import { TagInput } from "./tag-input";

export type EditablePatient = {
  id: string;
  nameAr: string;
  nameEn: string | null;
  /** Shown as typed originally in local format (0791 234 567). */
  phoneDisplay: string;
  sex: "male" | "female" | null;
  dob: string | null;
  allergies: string[];
  conditions: string[];
  medications: string[];
  whatsappOptIn: boolean;
  treatingMemberId: string | null;
  insurance: string | null;
  emergency: { name: string; phone: string; relation?: string } | null;
};

export type PractitionerChoice = { memberId: string; name: string };

const input = "rounded-button border border-line-strong px-3 py-2.5 text-start focus:border-brand";

/** New-patient or edit dialog (a native <dialog>: focus trap and Esc come for free). */
export function PatientFormDialog({
  mode,
  patient,
  triggerClassName,
  initialPhone,
  practitioners = [],
  defaultTreating,
  stayOnPage = false,
  label,
}: {
  mode: "create" | "edit";
  patient?: EditablePatient;
  triggerClassName: string;
  initialPhone?: string;
  /** The clinic's doctors, for the treating-doctor field (hidden when there are none). */
  practitioners?: PractitionerChoice[];
  /** A new patient's treating doctor when the person adding them is a doctor. */
  defaultTreating?: string;
  /** After saving an edit, stay on this page (the full record) instead of opening the patients panel. */
  stayOnPage?: boolean;
  /** The trigger's text, when «تعديل» / «مريض جديد» is not enough. */
  label?: string;
}) {
  const t = useTranslations("Patients");
  const locale = useLocale() as Locale;
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<ActionResult | null>(null);
  const [allergies, setAllergies] = useState<string[]>(patient?.allergies ?? []);
  const [conditions, setConditions] = useState<string[]>(patient?.conditions ?? []);
  const [medications, setMedications] = useState<string[]>(patient?.medications ?? []);
  const [nonce, setNonce] = useState(0);
  const body = useRef<HTMLDivElement>(null);

  const creating = mode === "create";

  function open() {
    setResult(null);
    setAllergies(patient?.allergies ?? []);
    setConditions(patient?.conditions ?? []);
    setMedications(patient?.medications ?? []);
    setNonce((n) => n + 1);
    dialog.current?.showModal();
  }

  // Let other parts of the page (the empty-state button) open this dialog.
  useEffect(() => {
    if (!creating) return;
    const handler = () => open();
    window.addEventListener("open-new-patient", handler);
    return () => window.removeEventListener("open-new-patient", handler);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [creating]);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "");
    const payload = {
      ...(creating ? {} : { id: patient!.id }),
      nameAr: text("nameAr"),
      nameEn: text("nameEn"),
      phone: text("phone"),
      sex: text("sex") || null,
      dob: text("dob"),
      insurance: text("insurance"),
      emergencyName: text("emergencyName"),
      emergencyPhone: text("emergencyPhone"),
      emergencyRelation: text("emergencyRelation"),
      allergies,
      conditions,
      medications,
      whatsappOptIn: form.get("whatsappOptIn") === "on",
      ...(practitioners.length ? { treatingMemberId: text("treatingMemberId") || null } : {}),
      ...(creating ? { dataConsent: form.get("dataConsent") === "on" } : {}),
    };
    startTransition(async () => {
      let res: ActionResult;
      try {
        res = creating ? await createPatientAction(payload) : await updatePatientAction(payload);
      } catch {
        setResult({ ok: false, error: "unknown" });
        body.current?.scrollTo({ top: 0 });
        return;
      }
      setResult(res);
      if (!res.ok) body.current?.scrollTo({ top: 0 });
      if (res.ok) {
        dialog.current?.close();
        if (stayOnPage && !creating) router.refresh();
        else {
          router.push(res.id ? `/patients?p=${res.id}` : "/patients");
          router.refresh();
        }
      }
    });
  }

  const fields = result && !result.ok && result.error === "validation" ? result.fields : {};
  const fieldError = (name: string) => {
    const code = fields[name];
    if (!code) return null;
    const known = ["nameRequired", "phoneInvalid", "dobInvalid", "consentRequired"];
    return t(`errors.${known.includes(code) ? code : "invalid"}`);
  };
  const err = (name: string) => {
    const message = fieldError(name);
    return message ? (
      <span role="alert" className="text-[13px] text-red-text-2">
        {message}
      </span>
    ) : null;
  };
  const topError =
    result &&
    !result.ok &&
    (result.error === "forbidden" ||
      result.error === "read_only" ||
      result.error === "unknown" ||
      result.error === "signed_out")
      ? t(`errors.${result.error}`)
      : null;
  const duplicate = result && !result.ok && result.error === "duplicate" ? result.existing : null;

  return (
    <>
      <button type="button" onClick={open} className={triggerClassName}>
        {label ?? (creating ? t("new") : t("edit"))}
      </button>
      <dialog
        ref={dialog}
        aria-labelledby={`patient-dialog-title-${mode}`}
        className="m-auto w-full max-w-xl max-sm:mb-0 max-sm:max-w-none max-sm:rounded-b-none rounded-dialog border border-line bg-surface p-0 shadow-[0_24px_60px_rgba(0,0,0,.18)] backdrop:bg-black/30"
      >
        <form key={nonce} onSubmit={onSubmit} noValidate className="flex max-h-[90vh] flex-col">
          <div className="flex items-center justify-between border-b border-line px-6 py-4">
            <h2 id={`patient-dialog-title-${mode}`} className="text-[18px] font-semibold">
              {creating ? t("newTitle") : t("editTitle")}
            </h2>
            <button
              type="button"
              aria-label={t("close")}
              onClick={() => dialog.current?.close()}
              className="rounded-control px-2 py-1 text-muted hover:bg-surface-2 hover:text-ink"
            >
              ×
            </button>
          </div>

          <div ref={body} className="flex flex-col gap-4 overflow-y-auto px-6 py-5">
            {topError && (
              <p role="alert" className="rounded-control bg-red-bg px-3 py-2 text-[14px] text-red-text">
                {topError}
              </p>
            )}
            {duplicate && (
              <div
                role="alert"
                className="rounded-card border border-amber-line bg-amber-bg px-4 py-3 text-[14px]"
              >
                <p className="font-medium text-amber-text">{t("duplicate.title")}</p>
                <p className="mt-0.5 text-muted">
                  {duplicate.nameAr} · {t("fileNo")}{" "}
                  <span className="num">{formatFileNo(duplicate.fileNo, locale)}</span>
                </p>
                {(["allergies", "conditions", "medications"] as const).map(
                  (key) =>
                    duplicate.alerts[key].length > 0 && (
                      <p key={key} className="break-words font-medium text-red-text">
                        {t(key)} · {duplicate.alerts[key].join("، ")}
                      </p>
                    ),
                )}
                <p>{t(duplicate.whatsappOptIn ? "duplicate.optedIn" : "duplicate.notOptedIn")}</p>
                <button
                  type="button"
                  onClick={() => {
                    dialog.current?.close();
                    router.push(`/patients?p=${duplicate.id}`);
                  }}
                  className="mt-2 rounded-button border border-line-strong bg-surface px-3 py-1.5 font-medium hover:bg-surface-2"
                >
                  {t("duplicate.open")}
                </button>
              </div>
            )}
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="flex flex-col gap-1.5">
                <span className="text-[14px] font-medium">{t("nameAr")} *</span>
                <input
                  name="nameAr"
                  defaultValue={patient?.nameAr}
                  autoComplete="off"
                  className={input}
                  required
                />
                {err("nameAr")}
              </label>
              <label className="flex flex-col gap-1.5">
                <span className="text-[14px] font-medium">{t("phone")} *</span>
                <input
                  name="phone"
                  dir="ltr"
                  inputMode="tel"
                  defaultValue={patient?.phoneDisplay ?? initialPhone ?? ""}
                  placeholder="0791 234 567"
                  autoComplete="off"
                  className={`${input} num`}
                  required
                />
                {err("phone")}
              </label>
              {creating && (
                <div className="flex flex-col gap-1">
                  <label className="flex items-center gap-2">
                    <input type="checkbox" name="dataConsent" className="size-4" />
                    <span>{t("consent")} *</span>
                  </label>
                  {err("dataConsent")}
                </div>
              )}
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  name="whatsappOptIn"
                  defaultChecked={patient?.whatsappOptIn ?? false}
                  className="size-4"
                />
                <span>{t("whatsappOptIn")}</span>
              </label>
              <label className="flex flex-col gap-1.5">
                <span className="text-[14px] font-medium">{t("sex")}</span>
                <select name="sex" defaultValue={patient?.sex ?? ""} className={input}>
                  <option value="">—</option>
                  <option value="female">{t("female")}</option>
                  <option value="male">{t("male")}</option>
                </select>
              </label>
              <label className="flex flex-col gap-1.5">
                <span className="text-[14px] font-medium">{t("dob")}</span>
                <DateInput
                  name="dob"
                  dir="ltr"
                  defaultValue={patient?.dob ?? ""}
                  className={`${input} num`}
                />
                {err("dob")}
              </label>
              {practitioners.length > 0 && (
                <label className="flex flex-col gap-1.5">
                  <span className="text-[14px] font-medium">{t("treating")}</span>
                  <select
                    name="treatingMemberId"
                    defaultValue={creating ? (defaultTreating ?? "") : (patient?.treatingMemberId ?? "")}
                    className={input}
                  >
                    <option value="">{t("treatingNone")}</option>
                    {practitioners.map((p) => (
                      <option key={p.memberId} value={p.memberId}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
            <TagInput
              label={t("allergies")}
              value={allergies}
              onChange={setAllergies}
              removeLabel={t("remove")}
            />
            <TagInput
              label={t("conditions")}
              value={conditions}
              onChange={setConditions}
              removeLabel={t("remove")}
            />
            <TagInput
              label={t("medications")}
              value={medications}
              onChange={setMedications}
              removeLabel={t("remove")}
            />
            <p className="-mt-2 text-[13px] text-muted">{t("tagsHint")}</p>
            <details
              open={Boolean(
                patient?.nameEn ||
                patient?.insurance ||
                patient?.emergency ||
                fields.emergencyPhone ||
                fields.insurance ||
                fields.nameEn,
              )}
            >
              <summary className="cursor-pointer py-3">{t("optionalProfile")}</summary>
              <div className="grid gap-4">
                {" "}
                <label className="flex flex-col gap-1.5">
                  <span className="text-[14px] font-medium">{t("nameEn")}</span>
                  <input
                    name="nameEn"
                    dir="ltr"
                    defaultValue={patient?.nameEn ?? ""}
                    autoComplete="off"
                    className={input}
                  />
                </label>
                <div className="grid gap-4 sm:grid-cols-2">
                  <label className="flex flex-col gap-1.5">
                    <span className="text-[14px] font-medium">{t("insurance")}</span>
                    <input
                      name="insurance"
                      maxLength={120}
                      defaultValue={patient?.insurance ?? ""}
                      autoComplete="off"
                      className={input}
                    />
                  </label>
                </div>
                <fieldset className="grid gap-4 rounded-card border border-line p-4 sm:grid-cols-3">
                  <legend className="px-1 text-[14px] font-medium">{t("emergency")}</legend>
                  <label className="flex flex-col gap-1.5">
                    <span className="text-[13px] text-muted">{t("emergencyName")}</span>
                    <input
                      name="emergencyName"
                      maxLength={120}
                      defaultValue={patient?.emergency?.name ?? ""}
                      autoComplete="off"
                      className={input}
                    />
                  </label>
                  <label className="flex flex-col gap-1.5">
                    <span className="text-[13px] text-muted">{t("emergencyPhone")}</span>
                    <input
                      name="emergencyPhone"
                      dir="ltr"
                      inputMode="tel"
                      defaultValue={patient?.emergency?.phone ?? ""}
                      placeholder="0791 234 567"
                      autoComplete="off"
                      className={`${input} num`}
                    />
                    {err("emergencyPhone")}
                  </label>
                  <label className="flex flex-col gap-1.5">
                    <span className="text-[13px] text-muted">{t("emergencyRelation")}</span>
                    <input
                      name="emergencyRelation"
                      maxLength={40}
                      defaultValue={patient?.emergency?.relation ?? ""}
                      placeholder={t("emergencyRelationExample")}
                      autoComplete="off"
                      className={input}
                    />
                  </label>
                </fieldset>
              </div>
            </details>{" "}
          </div>

          <div className="flex justify-end gap-2 border-t border-line bg-surface-3 px-6 py-3.5">
            <button
              type="button"
              onClick={() => dialog.current?.close()}
              className="rounded-button border border-line-strong px-4 py-2 font-medium hover:bg-surface-2"
            >
              {t("cancel")}
            </button>
            <button
              type="submit"
              disabled={pending}
              className="rounded-button bg-brand px-5 py-2 font-medium text-white hover:bg-brand-hover disabled:opacity-60"
            >
              {pending ? t("saving") : creating ? t("create") : t("save")}
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}
