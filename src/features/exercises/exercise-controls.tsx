"use client";

import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { useRouter } from "@/i18n/navigation";
import { assignExerciseAction, shareProgrammeAction, stopExerciseAction } from "./actions";

const input = "w-full rounded-button border border-line-strong bg-surface px-3 py-2 focus:border-brand";
const num = (v: string) => (v.trim() === "" ? null : Number(v));

export function AssignExercise({
  patientId,
  library,
}: {
  patientId: string;
  library: { id: string; name: string }[];
}) {
  const t = useTranslations("Exercises");
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [exerciseId, setExerciseId] = useState(library.length ? "" : "custom");
  const [custom, setCustom] = useState({ name: "", instructions: "" });
  const [d, setD] = useState({ sets: "3", reps: "10", holdSeconds: "", timesPerDay: "2", daysPerWeek: "5" });
  const [note, setNote] = useState("");
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  if (!open)
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="rounded-button bg-brand px-4 py-2 font-medium text-white hover:bg-brand-hover"
      >
        {t("assign")}
      </button>
    );
  const isCustom = exerciseId === "custom";
  return (
    <form
      className="grid w-full gap-3 rounded-card border border-line bg-surface p-4 sm:grid-cols-5"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        start(async () => {
          const res = await assignExerciseAction({
            patientId,
            ...(isCustom ? { custom } : { exerciseId }),
            sets: num(d.sets),
            reps: num(d.reps),
            holdSeconds: num(d.holdSeconds),
            timesPerDay: num(d.timesPerDay),
            daysPerWeek: num(d.daysPerWeek),
            note: note || null,
          });
          if (res.ok) {
            setOpen(false);
            setExerciseId(library.length ? "" : "custom");
            setCustom({ name: "", instructions: "" });
            setNote("");
            router.refresh();
          } else setError(t.has(`errors.${res.error}`) ? t(`errors.${res.error}`) : t("errors.unknown"));
        });
      }}
    >
      <label className="flex flex-col gap-1 sm:col-span-5">
        <span className="text-[14px] font-medium">{t("exercise")}</span>
        <select required value={exerciseId} onChange={(e) => setExerciseId(e.target.value)} className={input}>
          {library.length > 0 && (
            <option disabled value="">
              {t("choose")}
            </option>
          )}
          {library.map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
            </option>
          ))}
          <option value="custom">{t("custom")}</option>
        </select>
      </label>
      {isCustom && (
        <>
          <label className="flex flex-col gap-1 sm:col-span-5">
            <span className="text-[14px] font-medium">{t("name")}</span>
            <input
              required
              maxLength={120}
              value={custom.name}
              onChange={(e) => setCustom({ ...custom, name: e.target.value })}
              className={input}
            />
          </label>
          <label className="flex flex-col gap-1 sm:col-span-5">
            <span className="text-[14px] font-medium">{t("instructions")}</span>
            <textarea
              required
              rows={3}
              maxLength={1000}
              value={custom.instructions}
              onChange={(e) => setCustom({ ...custom, instructions: e.target.value })}
              className={input}
            />
          </label>
        </>
      )}
      {exerciseId && (
        <>
          <h3 className="sm:col-span-5 border-t border-line pt-3 font-medium">{t("programme")}</h3>
          {(["sets", "reps", "holdSeconds", "timesPerDay", "daysPerWeek"] as const).map((k) => (
            <label key={k} className="flex flex-col gap-1">
              <span className="text-[14px] font-medium">{t(`dose.${k}`)}</span>
              <input
                type="number"
                min={1}
                dir="ltr"
                value={d[k]}
                onChange={(e) => setD({ ...d, [k]: e.target.value })}
                className={input}
              />
            </label>
          ))}
          <label className="flex flex-col gap-1 sm:col-span-5">
            <span className="text-[14px] font-medium">{t("note")}</span>
            <input maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} className={input} />
          </label>
        </>
      )}{" "}
      {error && (
        <p role="alert" className="text-[14px] text-red-text-2 sm:col-span-5">
          {error}
        </p>
      )}
      <div className="flex gap-2 sm:col-span-5">
        <button
          type="submit"
          disabled={pending || !exerciseId}
          className="rounded-button bg-brand px-4 py-2 font-medium text-white hover:bg-brand-hover disabled:opacity-50"
        >
          {t("add")}
        </button>
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="rounded-button border border-line-strong px-4 py-2 font-medium hover:bg-surface-2"
        >
          {t("cancel")}
        </button>
      </div>
    </form>
  );
}

export function StopButton({ id }: { id: string }) {
  const t = useTranslations("Exercises");
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      disabled={pending}
      className="text-[14px] text-red-text-2 hover:underline print:hidden"
      onClick={() =>
        start(async () => {
          await stopExerciseAction(id);
          router.refresh();
        })
      }
    >
      {t("stop")}
    </button>
  );
}

export function ShareButton({ patientId }: { patientId: string }) {
  const t = useTranslations("Exercises");
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <span className="flex items-center gap-2">
      <button
        type="button"
        disabled={pending}
        className="rounded-button border border-wa-line bg-wa-bg px-4 py-2 font-medium text-wa-text disabled:opacity-50"
        onClick={() =>
          start(async () => {
            setError(null);
            const res = await shareProgrammeAction(patientId);
            if (res.ok && "url" in res) window.open(res.url, "_blank", "noopener");
            else if (!res.ok && t.has(`errors.${res.error}`)) setError(t(`errors.${res.error}`));
            else setError(t("errors.unknown"));
          })
        }
      >
        {t("whatsapp")}
      </button>
      {error && (
        <span role="alert" className="text-[14px] text-red-text-2">
          {error}
        </span>
      )}
    </span>
  );
}
