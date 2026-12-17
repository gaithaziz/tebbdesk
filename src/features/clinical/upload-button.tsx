"use client";

import { useTranslations } from "next-intl";
import { useRef, useState } from "react";
import { useRouter } from "@/i18n/navigation";
import { confirmUploadAction, requestUploadAction } from "./actions";

const MAX_SIDE = 2000;

/** Resizes a photo in the browser (max ~2000px, JPEG) before upload. X-rays and PDFs are sent as they are. */
async function compress(file: File): Promise<File> {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return file;
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  if (scale === 1 && file.size < 1_500_000) return file;
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
  return blob && blob.size < file.size
    ? new File([blob], file.name.replace(/\.\w+$/, ".jpg"), { type: "image/jpeg" })
    : file;
}

type Kind = "xray" | "photo" | "pdf" | "consent" | "other";

/** Picks a file, uploads it straight to storage with a signed URL, then confirms it. */
export function UploadButton({
  patientId,
  orderId,
  kind: defaultKind,
  folderId,
  folders,
  region,
  tooth,
  label,
  className,
}: {
  patientId: string;
  orderId?: string;
  kind: Kind;
  /** The clinic folder it goes in (Files tab); the server takes the kind from the folder. */
  folderId?: string;
  folders?: { id: string; kind: Kind; name: string }[];
  /** Body region for a progress photo. */
  region?: string | null;
  /** The tooth or area an X-ray is of, as written in the dental record. */
  tooth?: string | null;
  label: string;
  className: string;
}) {
  const t = useTranslations("Clinical.upload");
  const tf = useTranslations("Clinical.files");
  const [chosen, setChosen] = useState("");
  const destination = folders?.find((folder) => folder.id === chosen) ?? folders?.[0];
  const kind = destination?.kind ?? defaultKind;
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onPick(picked: File | undefined) {
    if (!picked) return;
    setBusy(true);
    setError(null);
    try {
      const file = kind === "xray" ? picked : await compress(picked);
      const asKind: Kind = kind === "photo" && file.type === "application/pdf" ? "pdf" : kind;
      const req = await requestUploadAction({
        patientId,
        orderId: orderId ?? null,
        kind: asKind,
        mime: file.type,
        sizeBytes: file.size,
        originalName: picked.name,
        region: region ?? null,
        tooth: tooth ?? null,
        folderId: destination?.id ?? folderId ?? null,
      });
      if (!req.ok || !("uploadUrl" in req)) return setError(t(`errors.${req.ok ? "unknown" : req.error}`));
      const put = await fetch(req.uploadUrl, {
        method: "PUT",
        body: file,
        headers: { "Content-Type": file.type },
      });
      if (!put.ok) return setError(t("errors.unknown"));
      const done = await confirmUploadAction(req.fileId);
      if (!done.ok) return setError(t(`errors.${done.error}`));
      router.refresh();
    } catch {
      setError(t("errors.unknown"));
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  }

  return (
    <span className="inline-flex max-w-full flex-col items-start gap-2">
      {folders && destination && (
        <label className="flex max-w-full flex-col gap-1 text-sm">
          {tf("destination")}
          <select
            disabled={busy}
            value={destination.id}
            onChange={(e) => {
              setChosen(e.target.value);
              setError(null);
            }}
            className="min-h-11 max-w-full rounded-button border border-line-strong px-3"
          >
            {folders.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <button
        type="button"
        disabled={busy || (!!folders && !destination)}
        onClick={() => input.current?.click()}
        className={className}
      >
        {busy ? t("uploading") : label}
      </button>
      <input
        ref={input}
        type="file"
        hidden
        accept="image/jpeg,image/png,image/webp,application/pdf"
        onChange={(e) => onPick(e.target.files?.[0])}
      />
      {error && (
        <span role="alert" className="text-[13px] text-red-text-2">
          {error}
        </span>
      )}
    </span>
  );
}
