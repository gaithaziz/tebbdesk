"use client";

import { useTranslations } from "next-intl";
import { useState, useTransition, type ReactNode } from "react";
import { useRouter } from "@/i18n/navigation";
import {
  addNoteAction,
  amendNoteAction,
  createOrderAction,
  reviewOrderAction,
  signNoteAction,
  updateNoteAction,
} from "./actions";

const field = "rounded-button border border-line-strong px-3 py-2.5 text-start focus:border-brand";
const secondary =
  "rounded-button border border-line-strong px-3 py-1.5 text-[14px] font-medium hover:bg-surface-2";

type Result = { ok: boolean; error?: string };

/** Runs an action, refreshes on success, shows a translated error otherwise. */
function useRun() {
  const t = useTranslations("Clinical.errors");
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const run = (fn: () => Promise<Result>, after?: () => void) =>
    start(async () => {
      const res = await fn();
      if (res.ok) {
        setError(null);
        after?.();
        router.refresh();
      } else
        setError(
          t(
            res.error &&
              [
                "empty",
                "signed",
                "not_author",
                "not_signed",
                "forbidden",
                "not_found",
                "invalid_state",
                "read_only",
              ].includes(res.error)
              ? res.error
              : "unknown",
          ),
        );
    });
  return { run, pending, error };
}

const Err = ({ message }: { message: string | null }) =>
  message ? (
    <p role="alert" className="text-[14px] text-red-text-2">
      {message}
    </p>
  ) : null;

export function SectionMenu({ children }: { children: ReactNode }) {
  return (
    <details
      className="open:basis-full"
      onClick={(event) => {
        if (
          event.target instanceof Element &&
          event.target.closest("a") &&
          !event.metaKey &&
          !event.ctrlKey &&
          !event.shiftKey
        ) {
          event.currentTarget.open = false;
          event.currentTarget.querySelector("summary")?.focus({ preventScroll: true });
        }
      }}
    >
      {children}
    </details>
  );
}

export function NoteComposer({ patientId }: { patientId: string }) {
  const t = useTranslations("Clinical.notes");
  const [text, setText] = useState("");
  const { run, pending, error } = useRun();
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        run(
          () => addNoteAction({ patientId, body: text }),
          () => setText(""),
        );
      }}
    >
      <label className="text-[14px] font-medium" htmlFor="new-note">
        {t("new")}
      </label>
      <textarea
        id="new-note"
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={4}
        maxLength={10000}
        className={field}
      />
      <Err message={error} />
      <button
        type="submit"
        disabled={pending || !text.trim()}
        className="self-start rounded-button bg-brand px-4 py-2 font-medium text-white disabled:opacity-50"
      >
        {t("saveDraft")}
      </button>
    </form>
  );
}

/** Draft: edit or sign. Signed: amend (a new signed row). Only the author sees draft actions. */
export function NoteActions({
  id,
  body,
  signed,
  isAuthor,
  canWrite,
}: {
  id: string;
  body: string;
  signed: boolean;
  isAuthor: boolean;
  canWrite: boolean;
}) {
  const t = useTranslations("Clinical.notes");
  const [mode, setMode] = useState<"view" | "edit" | "amend">("view");
  const [text, setText] = useState(body);
  const { run, pending, error } = useRun();
  if (!canWrite) return null;
  if (mode !== "view") {
    const amend = mode === "amend";
    return (
      <form
        className="mt-2 flex flex-col gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          run(
            () => (amend ? amendNoteAction({ id, body: text }) : updateNoteAction({ id, body: text })),
            () => setMode("view"),
          );
        }}
      >
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={3}
          maxLength={10000}
          aria-label={amend ? t("amend") : t("edit")}
          className={field}
        />
        {amend && <p className="text-[13px] text-muted">{t("amendHint")}</p>}
        <Err message={error} />
        <div className="flex gap-2">
          <button
            type="submit"
            disabled={pending || !text.trim()}
            className="rounded-button bg-brand px-3 py-1.5 text-[14px] font-medium text-white disabled:opacity-50"
          >
            {amend ? t("saveAmend") : t("save")}
          </button>
          <button type="button" onClick={() => setMode("view")} className={secondary}>
            {t("cancel")}
          </button>
        </div>
      </form>
    );
  }
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      {!signed && isAuthor && (
        <>
          <button
            type="button"
            onClick={() => {
              setText(body);
              setMode("edit");
            }}
            className={secondary}
          >
            {t("resume")}
          </button>
          <button
            type="button"
            disabled={pending}
            onClick={() => run(() => signNoteAction(id))}
            className={secondary}
          >
            {t("sign")}
          </button>
        </>
      )}
      {signed && (
        <button
          type="button"
          onClick={() => {
            setText("");
            setMode("amend");
          }}
          className={secondary}
        >
          {t("amend")}
        </button>
      )}
      <Err message={error} />
    </div>
  );
}

export function OrderForm({ patientId }: { patientId: string }) {
  const t = useTranslations("Clinical.orders");
  const [type, setType] = useState<"lab" | "imaging" | "other">("lab");
  const [name, setName] = useState("");
  const [due, setDue] = useState("");
  const { run, pending, error } = useRun();
  return (
    <form
      className="grid gap-3 sm:grid-cols-[8rem_1fr_10rem_auto] sm:items-end"
      onSubmit={(e) => {
        e.preventDefault();
        run(
          () => createOrderAction({ patientId, type, name, dueDate: due }),
          () => {
            setName("");
            setDue("");
          },
        );
      }}
    >
      <label className="flex flex-col gap-1">
        <span className="text-[13px] text-muted">{t("type")}</span>
        <select value={type} onChange={(e) => setType(e.target.value as typeof type)} className={field}>
          {(["lab", "imaging", "other"] as const).map((k) => (
            <option key={k} value={k}>
              {t(`types.${k}`)}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-[13px] text-muted">{t("name")}</span>
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} className={field} />
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-[13px] text-muted">{t("due")}</span>
        <input
          type="date"
          dir="ltr"
          value={due}
          onChange={(e) => setDue(e.target.value)}
          className={`${field} num`}
        />
      </label>
      <button
        type="submit"
        disabled={pending || !name.trim()}
        className="rounded-button bg-brand px-4 py-2.5 font-medium text-white disabled:opacity-50"
      >
        {t("request")}
      </button>
      <div className="sm:col-span-4">
        <Err message={error} />
      </div>
    </form>
  );
}

export function ReviewButton({ id, children }: { id: string; children: ReactNode }) {
  const { run, pending, error } = useRun();
  return (
    <span className="inline-flex flex-col gap-1">
      <button
        type="button"
        disabled={pending}
        onClick={() => run(() => reviewOrderAction(id))}
        className={secondary}
      >
        {children}
      </button>
      <Err message={error} />
    </span>
  );
}
