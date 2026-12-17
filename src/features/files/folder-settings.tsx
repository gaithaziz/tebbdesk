"use client";

import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { useRouter } from "@/i18n/navigation";
import { moveFolderAction, saveFolderAction, setFolderHiddenAction } from "./actions";
import type { Folder } from "./folders";

const field = "rounded-button border border-line-strong bg-surface px-3 py-2 text-start focus:border-brand";
const quiet =
  "rounded-button px-3 py-2 text-[14px] text-muted hover:bg-surface-2 hover:text-ink disabled:opacity-40";

/** A folder's name as shown: its own, or the starting name of its kind in the reader's language. */
export function useFolderName() {
  const t = useTranslations("Clinical.files.groups");
  return (f: Pick<Folder, "preset" | "name">) => f.name ?? (f.preset ? t(f.preset) : "—");
}

function Row({
  reorder = false,
  folder,
  first,
  last,
  onError,
}: {
  reorder?: boolean;
  folder: Folder;
  first: boolean;
  last: boolean;
  onError: (key: string) => void;
}) {
  const t = useTranslations("Settings.files");
  const nameOf = useFolderName();
  const router = useRouter();
  const shown = nameOf(folder);
  const [name, setName] = useState(shown);
  const [pending, start] = useTransition();
  const run = (fn: () => Promise<{ ok: boolean; error?: string }>) =>
    start(async () => {
      const res = await fn();
      if (res.ok) router.refresh();
      else onError(res.error === "last_folder" ? "lastFolder" : "invalid");
    });
  const [editing, setEditing] = useState(false);
  const changed = name.trim() !== shown;
  return (
    <li className="flex flex-wrap items-center gap-2 py-2">
      {reorder && !folder.hidden && (
        <span className="flex">
          <button
            type="button"
            aria-label={t("up", { name: shown })}
            disabled={pending || first}
            onClick={() => run(() => moveFolderAction({ id: folder.id, dir: "up" }))}
            className={quiet}
          >
            ↑
          </button>
          <button
            type="button"
            aria-label={t("down", { name: shown })}
            disabled={pending || last}
            onClick={() => run(() => moveFolderAction({ id: folder.id, dir: "down" }))}
            className={quiet}
          >
            ↓
          </button>
        </span>
      )}
      {!editing ? (
        <span className="flex-1">{shown}</span>
      ) : (
        <input
          aria-label={t("name")}
          maxLength={40}
          value={name}
          disabled={folder.hidden}
          onChange={(e) => setName(e.target.value)}
          className={`${field} min-w-0 flex-1 disabled:bg-surface-2 disabled:text-muted`}
        />
      )}
      {!folder.hidden && (
        <button
          type="button"
          className={quiet}
          onClick={() => {
            setEditing(!editing);
            setName(shown);
          }}
        >
          {editing ? t("done") : t("rename")}
        </button>
      )}{" "}
      {changed && !folder.hidden && (
        <button
          type="button"
          disabled={pending || !name.trim()}
          onClick={() => run(() => saveFolderAction({ id: folder.id, name }))}
          className="rounded-button bg-brand px-3 py-2 text-[14px] font-medium text-white disabled:opacity-50"
        >
          {t("save")}
        </button>
      )}
      {(folder.hidden || editing) && (
        <button
          type="button"
          disabled={pending}
          onClick={() => run(() => setFolderHiddenAction({ id: folder.id, hidden: !folder.hidden }))}
          className={quiet}
        >
          {folder.hidden ? t("show") : t("hide")}
        </button>
      )}
    </li>
  );
}

/** The owner's folder list: shown folders in order (rename, move up or down, hide), then hidden ones (bring back). */
export function FolderSettings({ folders }: { folders: Folder[] }) {
  const t = useTranslations("Settings.files");
  const router = useRouter();
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [reorder, setReorder] = useState(false);
  const shown = folders.filter((f) => !f.hidden);
  const hidden = folders.filter((f) => f.hidden);
  return (
    <div className="flex flex-col gap-6">
      <section aria-labelledby="folders-shown">
        <h2 id="folders-shown" className="mb-1 text-[16px] font-semibold">
          {t("shown")}{" "}
          <button
            type="button"
            className="ms-3 text-brand underline"
            aria-pressed={reorder}
            onClick={() => setReorder(!reorder)}
          >
            {reorder ? t("done") : t("reorder")}
          </button>
        </h2>
        <ul className="divide-y divide-line-soft">
          {shown.map((f, i) => (
            <Row
              key={`${f.id}:${f.name}:${i}`}
              reorder={reorder}
              folder={f}
              first={i === 0}
              last={i === shown.length - 1}
              onError={(k) => setError(t(`errors.${k}`))}
            />
          ))}
        </ul>
        <form
          className="mt-3 flex flex-wrap items-center gap-2 border-t border-line pt-4"
          onSubmit={(e) => {
            e.preventDefault();
            setError(null);
            start(async () => {
              const res = await saveFolderAction({ name });
              if (res.ok) {
                setName("");
                router.refresh();
              } else setError(t("errors.invalid"));
            });
          }}
        >
          <input
            required
            maxLength={40}
            aria-label={t("newFolder")}
            placeholder={t("example")}
            value={name}
            onChange={(e) => setName(e.target.value)}
            className={`${field} min-w-0 flex-1`}
          />
          <button
            type="submit"
            disabled={pending || !name.trim()}
            className="rounded-button bg-brand px-4 py-2 font-medium text-white hover:bg-brand-hover disabled:opacity-50"
          >
            {t("add")}
          </button>
        </form>
      </section>
      {hidden.length > 0 && (
        <section aria-labelledby="folders-hidden">
          <h2 id="folders-hidden" className="mb-1 text-[16px] font-semibold">
            {t("hiddenTitle")}
          </h2>
          <p className="mb-1 text-[14px] text-muted">{t("hiddenHint")}</p>
          <ul className="divide-y divide-line-soft">
            {hidden.map((f) => (
              <Row key={f.id} folder={f} first last onError={(k) => setError(t(`errors.${k}`))} />
            ))}
          </ul>
        </section>
      )}
      {error && (
        <p role="alert" className="text-[14px] text-red-text-2">
          {error}
        </p>
      )}
    </div>
  );
}
