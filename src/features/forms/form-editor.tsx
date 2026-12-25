"use client";

import { DateInput } from "@/components/ui/date-input";
import { useLocale, useTranslations } from "next-intl";
import { useState, useTransition, useId, type ReactNode } from "react";
import { useRouter } from "@/i18n/navigation";
import { amendFormAction, createFormAction, saveFormAction, signFormAction } from "./actions";
import { asks, type Field, type FormTemplate, type FormValues } from "./template";

const input = "w-full rounded-button border border-line-strong bg-surface px-3 py-2 focus:border-brand";
const primary =
  "rounded-button bg-brand px-4 py-2 font-medium text-white hover:bg-brand-hover disabled:opacity-50";
const secondary =
  "rounded-button border border-line-strong px-4 py-2 font-medium hover:bg-surface-2 disabled:opacity-50";

const lab = (o: { labelAr: string; labelEn: string }, locale: string) =>
  locale === "en" ? o.labelEn : o.labelAr;

function FieldInput({
  id,
  f,
  value,
  onChange,
  locale,
}: {
  /** Ties the field to its label. */
  id: string;
  f: Field;
  value: unknown;
  onChange: (v: unknown) => void;
  locale: string;
}) {
  switch (f.type) {
    case "longtext":
      return (
        <textarea
          id={id}
          rows={3}
          maxLength={f.maxLength ?? 2000}
          value={(value as string) ?? ""}
          onChange={(e) => onChange(e.target.value)}
          className={input}
        />
      );
    case "text":
      return (
        <input
          id={id}
          maxLength={f.maxLength ?? 200}
          value={(value as string) ?? ""}
          onChange={(e) => onChange(e.target.value)}
          className={input}
        />
      );
    case "number":
      return (
        <div className="flex items-center gap-2">
          <input
            id={id}
            type="number"
            inputMode="decimal"
            dir="ltr"
            min={f.min}
            max={f.max}
            step={f.decimals ? 1 / 10 ** f.decimals : 1}
            value={(value as number | undefined) ?? ""}
            onChange={(e) => onChange(e.target.value === "" ? undefined : Number(e.target.value))}
            className={input}
          />
          {f.unit && <span className="text-[14px] text-muted">{f.unit}</span>}
        </div>
      );
    case "scale": {
      const steps = Array.from({ length: f.max - f.min + 1 }, (_, i) => f.min + i);
      return (
        <div role="radiogroup" aria-label={lab(f, locale)} className="flex flex-wrap gap-1.5">
          {steps.map((n) => (
            <button
              key={n}
              type="button"
              role="radio"
              aria-checked={value === n}
              onClick={() => onChange(value === n ? undefined : n)}
              className={`num size-11 rounded-control border text-[15px] ${value === n ? "border-brand bg-brand text-white" : "border-line-strong hover:bg-surface-2"}`}
            >
              {new Intl.NumberFormat(locale === "ar" ? "ar-JO" : "en").format(n)}
            </button>
          ))}
        </div>
      );
    }
    case "boolean":
      return (
        <input
          id={id}
          type="checkbox"
          checked={value === true}
          onChange={(e) => onChange(e.target.checked)}
          className="size-6 self-start"
        />
      );
    case "select":
      return (
        <select
          id={id}
          value={(value as string) ?? ""}
          onChange={(e) => onChange(e.target.value || undefined)}
          className={input}
        >
          <option value="" />
          {f.options.map((o) => (
            <option key={o.value} value={o.value}>
              {lab(o, locale)}
            </option>
          ))}
        </select>
      );
    case "multiselect": {
      const current = (value as string[] | undefined) ?? [];
      return (
        <div role="group" aria-label={lab(f, locale)} className="flex flex-wrap gap-x-5 gap-y-2">
          {f.options.map((o) => (
            <label key={o.value} className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={current.includes(o.value)}
                onChange={(e) =>
                  onChange(e.target.checked ? [...current, o.value] : current.filter((x) => x !== o.value))
                }
              />
              {lab(o, locale)}
            </label>
          ))}
        </div>
      );
    }
    case "date":
      return (
        <DateInput
          id={id}
          dir="ltr"
          value={(value as string) ?? ""}
          onChange={(e) => onChange(e.target.value || undefined)}
          className={`${input} max-w-48`}
        />
      );
  }
}

function Label({ htmlFor, children }: { htmlFor?: string; children: ReactNode }) {
  const style = "text-[14px] font-medium";
  return htmlFor ? (
    <label htmlFor={htmlFor} className={style}>
      {children}
    </label>
  ) : (
    <span className={style}>{children}</span>
  );
}

/**
 * Edits a draft (save, sign) or, for a signed form, writes a correction (`amend`). Required fields are marked and
 * checked on signing; a draft can be saved partly filled.
 */
export function FormEditor({
  entryId,
  template,
  initial,
  sex,
  amend,
}: {
  entryId: string;
  template: FormTemplate;
  initial: FormValues;
  /** The patient's, to leave out questions that don't apply. */
  sex?: string | null;
  amend?: boolean;
}) {
  const t = useTranslations("Forms");
  const locale = useLocale();
  const router = useRouter();
  const ids = useId();
  const [values, setValues] = useState<FormValues>(initial);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [open, setOpen] = useState(!amend);

  function fail(res: { error?: string; issues?: { field: string; code: string }[] }) {
    if (res.issues?.length) {
      const names = res.issues
        .map((i) => template.sections.flatMap((s) => s.fields).find((f) => f.key === i.field))
        .filter(Boolean)
        .map((f) => lab(f!, locale));
      setError(`${t(`errors.${res.error === "incomplete" ? "incomplete" : "invalid"}`)} ${names.join("، ")}`);
    } else setError(t.has(`errors.${res.error}`) ? t(`errors.${res.error}`) : t("errors.unknown"));
  }

  if (!open)
    return (
      <button type="button" className="text-[14px] text-brand hover:underline" onClick={() => setOpen(true)}>
        {t("amend")}
      </button>
    );
  return (
    <form
      className="mt-3 flex flex-col gap-5 rounded-card border border-line p-4"
      onSubmit={(e) => e.preventDefault()}
    >
      {template.sections.map((s) => (
        <fieldset key={s.titleEn} className="flex flex-col gap-3">
          <legend className="mb-1 text-[14px] font-semibold text-muted">
            {lab({ labelAr: s.titleAr, labelEn: s.titleEn }, locale)}
          </legend>
          {s.fields
            .filter((f) => asks(f, sex, initial[f.key]))
            .map((f) => (
              <div key={f.key} className="flex flex-col gap-1">
                {/* Scales and checklists name their own group; every other field is named by this label. */}
                <Label
                  htmlFor={f.type === "scale" || f.type === "multiselect" ? undefined : `${ids}-${f.key}`}
                >
                  {lab(f, locale)}
                  {f.required && (
                    <span aria-hidden className="text-red-text-2">
                      {" "}
                      *
                    </span>
                  )}
                </Label>
                <FieldInput
                  id={`${ids}-${f.key}`}
                  f={f}
                  value={values[f.key]}
                  locale={locale}
                  onChange={(v) => {
                    setSaved(false);
                    setValues((p) => {
                      const n = { ...p };
                      if (v === undefined) delete n[f.key];
                      else n[f.key] = v;
                      return n;
                    });
                  }}
                />
                {(locale === "en" ? f.hintEn : f.hintAr) && (
                  <span className="text-[13px] text-muted">{locale === "en" ? f.hintEn : f.hintAr}</span>
                )}
              </div>
            ))}
        </fieldset>
      ))}
      {error && (
        <p role="alert" className="text-[14px] text-red-text-2">
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {amend ? (
          <>
            <button
              type="button"
              disabled={pending}
              className={primary}
              onClick={() =>
                start(async () => {
                  setError(null);
                  const res = await amendFormAction({ id: entryId, values });
                  if (res.ok) {
                    setOpen(false);
                    router.refresh();
                  } else fail(res);
                })
              }
            >
              {t("saveAmendment")}
            </button>
            <button type="button" className={secondary} onClick={() => setOpen(false)}>
              {t("cancel")}
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              disabled={pending}
              className={secondary}
              onClick={() =>
                start(async () => {
                  setError(null);
                  const res = await saveFormAction({ id: entryId, values });
                  if (res.ok) {
                    setSaved(true);
                    router.refresh();
                  } else fail(res);
                })
              }
            >
              {t("saveDraft")}
            </button>
            <button
              type="button"
              disabled={pending}
              className={primary}
              onClick={() =>
                start(async () => {
                  setError(null);
                  const saveRes = await saveFormAction({ id: entryId, values });
                  if (!saveRes.ok) return fail(saveRes);
                  const res = await signFormAction(entryId);
                  if (res.ok) router.refresh();
                  else fail(res);
                })
              }
            >
              {t("sign")}
            </button>
            {saved && (
              <span role="status" className="text-[14px] text-good-text">
                {t("saved")}
              </span>
            )}
          </>
        )}
      </div>
    </form>
  );
}

export function NewFormPicker({
  patientId,
  templates,
}: {
  patientId: string;
  templates: { key: string; titleAr: string; titleEn: string }[];
}) {
  const t = useTranslations("Forms");
  const locale = useLocale();
  const router = useRouter();
  const [key, setKey] = useState(templates[0]?.key ?? "");
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  if (templates.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <select
        aria-label={t("template")}
        value={key}
        onChange={(e) => setKey(e.target.value)}
        className="rounded-button border border-line-strong bg-surface px-3 py-2"
      >
        {templates.map((x) => (
          <option key={x.key} value={x.key}>
            {lab({ labelAr: x.titleAr, labelEn: x.titleEn }, locale)}
          </option>
        ))}
      </select>
      <button
        type="button"
        disabled={pending}
        className={primary}
        onClick={() =>
          start(async () => {
            setError(null);
            const res = await createFormAction({ patientId, templateKey: key });
            if (res.ok) router.refresh();
            else setError(t.has(`errors.${res.error}`) ? t(`errors.${res.error}`) : t("errors.unknown"));
          })
        }
      >
        {t("new")}
      </button>
      {error && (
        <span role="alert" className="text-[14px] text-red-text-2">
          {error}
        </span>
      )}
    </div>
  );
}
