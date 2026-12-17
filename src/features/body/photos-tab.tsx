import { getTranslations } from "next-intl/server";
import type { Locale } from "@/i18n/routing";
import { formatDate } from "@/lib/format";
import { RemoveEntryButton } from "@/features/records/remove-controls";
import { PhotoRegionPicker } from "./photo-region-picker";
import { photoAreasFor } from "./regions";
import type { PhotoRow } from "./photos";
import { SignedImage } from "./signed-image";

/** Photos grouped by body region, oldest to newest, with a before/after pair per region that has at least two. */
export async function PhotosTab({
  patientId,
  photos,
  canUpload,
  removable = [],
  pack,
  locale,
}: {
  patientId: string;
  photos: PhotoRow[];
  canUpload: boolean;
  /** Photos this person may remove. */
  removable?: string[];
  /** The clinic's specialty pack: dental clinics get dental photo areas instead of body regions. */
  pack: string;
  locale: Locale;
}) {
  const history = (await getTranslations("Clinical"))("photoHistory");
  const t = await getTranslations("Body");
  const groups = new Map<string, PhotoRow[]>();
  for (const p of photos) groups.set(p.region ?? "other", [...(groups.get(p.region ?? "other") ?? []), p]);
  const name = (k: string) => (k === "other" ? t("photos.other") : t(`regions.${k}`));
  return (
    <section className="mt-5 flex flex-col gap-6">
      {canUpload && (
        <PhotoRegionPicker patientId={patientId} label={t("photos.upload")} areas={photoAreasFor(pack)} />
      )}
      {photos.length === 0 && <p className="text-muted">{t("photos.none")}</p>}
      {[...groups.entries()].map(([region, rows]) => {
        const first = rows[0];
        const last = rows[rows.length - 1];
        return (
          <div key={region}>
            <h3 className="text-[16px] font-semibold">{name(region)}</h3>
            {rows.length > 1 && (
              <div className="mt-2 grid max-w-2xl grid-cols-2 gap-3 rounded-card border border-line bg-surface p-3">
                {[
                  [first, t("photos.before")],
                  [last, t("photos.after")],
                ].map(([p, label]) => (
                  <figure key={(p as PhotoRow).id} className="flex flex-col gap-1">
                    <SignedImage
                      fileId={(p as PhotoRow).id}
                      alt={`${label as string} · ${name(region)}`}
                      className="aspect-[4/3] w-full rounded-control object-cover"
                    />
                    <figcaption className="num text-[13px] text-muted">
                      {label as string} · {formatDate((p as PhotoRow).uploadedAt, locale)}
                    </figcaption>
                  </figure>
                ))}
              </div>
            )}
            <details open={rows.length === 1}>
              <summary className="cursor-pointer py-2">{history}</summary>{" "}
              <ul className="mt-2 grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-6">
                {rows.map((p) => (
                  <li key={p.id} className="flex flex-col gap-1">
                    <SignedImage
                      fileId={p.id}
                      alt={`${name(region)} ${formatDate(p.uploadedAt, locale)}`}
                      className="aspect-square w-full rounded-control object-cover"
                    />
                    <span className="num text-[12px] text-muted">{formatDate(p.uploadedAt, locale)}</span>
                    {removable.includes(p.id) && <RemoveEntryButton kind="file" id={p.id} />}
                  </li>
                ))}
              </ul>
            </details>
          </div>
        );
      })}
    </section>
  );
}
