"use client";

import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { useRouter } from "@/i18n/navigation";
import { archiveBranchAction, createBranchAction, updateBranchAction } from "./actions";

const input =
  "h-10 w-full rounded-button border border-line-strong bg-surface px-3 text-[15px] outline-none focus:border-brand focus:ring-4 focus:ring-brand/10";

type Values = { name: string; address: string; mapUrl: string; phone: string };

function useRun() {
  const t = useTranslations("Branches.errors");
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  function run(fn: () => Promise<{ ok: boolean } & Record<string, unknown>>, after?: () => void) {
    setError(null);
    setDone(false);
    start(async () => {
      const res = await fn();
      if (res.ok) {
        setDone(true);
        after?.();
        router.refresh();
      } else {
        const code = typeof res.error === "string" ? res.error : "unknown";
        setError(t.has(code) ? t(code) : t("unknown"));
      }
    });
  }
  return { run, pending, error, done };
}

function Fields({ v, set }: { v: Values; set: (v: Values) => void }) {
  const t = useTranslations("Branches");
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="flex flex-col gap-1.5">
        <span className="text-[14px] font-medium text-ink-2">{t("name")}</span>
        <input
          required
          value={v.name}
          onChange={(e) => set({ ...v, name: e.target.value })}
          className={input}
        />
      </label>
      <label className="flex flex-col gap-1.5">
        <span className="text-[14px] font-medium text-ink-2">{t("phone")}</span>
        <input
          type="tel"
          dir="ltr"
          value={v.phone}
          onChange={(e) => set({ ...v, phone: e.target.value })}
          className={input}
        />
      </label>
      <label className="flex flex-col gap-1.5">
        <span className="text-[14px] font-medium text-ink-2">{t("address")}</span>
        <input value={v.address} onChange={(e) => set({ ...v, address: e.target.value })} className={input} />
      </label>
      <label className="flex flex-col gap-1.5">
        <span className="text-[14px] font-medium text-ink-2">{t("mapUrl")}</span>
        <input
          type="url"
          dir="ltr"
          value={v.mapUrl}
          onChange={(e) => set({ ...v, mapUrl: e.target.value })}
          className={input}
        />
      </label>
    </div>
  );
}

const payload = (v: Values) => ({
  name: v.name,
  address: v.address || null,
  mapUrl: v.mapUrl || null,
  phone: v.phone || null,
});

export function NewBranchForm() {
  const t = useTranslations("Branches");
  const { run, pending, error } = useRun();
  const empty = { name: "", address: "", mapUrl: "", phone: "" };
  const [v, setV] = useState<Values>(empty);
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        run(
          () => createBranchAction(payload(v)),
          () => setV(empty),
        );
      }}
    >
      <Fields v={v} set={setV} />
      {error && (
        <p role="alert" className="text-[14px] text-red-text-2">
          {error}
        </p>
      )}
      <div>
        <button
          type="submit"
          disabled={pending}
          className="h-10 rounded-button bg-brand px-4 text-[15px] font-medium text-white hover:bg-brand-hover disabled:opacity-60"
        >
          {t("add")}
        </button>
      </div>
    </form>
  );
}

export function BranchEditForm({
  branch,
  canArchive,
}: {
  branch: { id: string; name: string; address: string | null; mapUrl: string | null; phone: string | null };
  canArchive: boolean;
}) {
  const t = useTranslations("Branches");
  const { run, pending, error, done } = useRun();
  const [v, setV] = useState<Values>({
    name: branch.name,
    address: branch.address ?? "",
    mapUrl: branch.mapUrl ?? "",
    phone: branch.phone ?? "",
  });
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        run(() => updateBranchAction({ id: branch.id, ...payload(v) }));
      }}
    >
      <Fields v={v} set={setV} />
      {error && (
        <p role="alert" className="text-[14px] text-red-text-2">
          {error}
        </p>
      )}
      {done && !error && (
        <p role="status" className="text-[14px] text-good-text">
          {t("saved")}
        </p>
      )}
      <div className="flex flex-wrap gap-3">
        <button
          type="submit"
          disabled={pending}
          className="h-10 rounded-button bg-brand px-4 text-[15px] font-medium text-white hover:bg-brand-hover disabled:opacity-60"
        >
          {t("save")}
        </button>
        {canArchive && (
          <button
            type="button"
            disabled={pending}
            onClick={() => {
              if (window.confirm(t("confirmArchive", { name: branch.name })))
                run(() => archiveBranchAction(branch.id));
            }}
            className="h-10 rounded-button border border-line-strong px-4 text-[15px] hover:bg-surface-3 disabled:opacity-60"
          >
            {t("archive")}
          </button>
        )}
      </div>
    </form>
  );
}
