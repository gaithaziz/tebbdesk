"use client";

import { Link } from "@/i18n/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState, useTransition } from "react";
import { useRouter } from "@/i18n/navigation";
import { brandStyle, contrastWithWhite, DEFAULT_BRAND, deriveBrand } from "@/lib/brand";
import { removeLogoAction, saveIdentityAction, uploadLogoAction } from "./clinic-actions";
import { ClinicMark } from "./clinic-mark";
import { ColourTools } from "./colour-tools";
import { LogoEditor } from "./logo-editor";
import { paletteFromImage } from "./logo-palette";

type Initial = {
  slug: string;
  logoKey: string | null;
  nameAr: string;
  nameEn: string | null;
  brandColor: string;
  address: string | null;
  mapUrl: string | null;
  phone: string | null;
  bookingEnabled: boolean;
};

const PRESETS = [DEFAULT_BRAND, "#1F5FBF", "#7A3FA0", "#B5483A", "#A66A00", "#3B4A57"];
const field = "w-full rounded-button border border-line-strong bg-surface px-3 py-2 focus:border-brand";

/** The URL the clinic's logo is served from (same origin, so its pixels can be read for the palette). */
const logoUrl = (slug: string, logoKey: string) =>
  `/api/logo/${slug}?v=${encodeURIComponent(logoKey.split("/").pop() ?? "")}`;

async function toPngFile(canvas: HTMLCanvasElement): Promise<File> {
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("encode");
  return new File([blob], "logo.png", { type: "image/png" });
}

function LogoPicker({
  slug,
  logoKey,
  nameAr,
  onPalette,
}: {
  slug: string;
  logoKey: string | null;
  nameAr: string;
  /** The colours of a newly cropped logo, before it is uploaded. */
  onPalette: (colours: string[]) => void;
}) {
  const t = useTranslations("Settings.clinic.logo");
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<ImageBitmap | null>(null);
  async function pick(file: File | undefined) {
    if (!file) return;
    setError(null);
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) return setError(t("errors.bad_type"));
    try {
      setEditing(await createImageBitmap(file));
    } catch {
      setError(t("errors.unknown"));
    }
  }
  async function upload(canvas: HTMLCanvasElement) {
    editing?.close();
    setEditing(null);
    setBusy(true);
    try {
      onPalette(paletteFromImage(canvas));
      const body = new FormData();
      body.set("logo", await toPngFile(canvas));
      const res = await uploadLogoAction(body);
      if (res.ok) router.refresh();
      else setError(t.has(`errors.${res.error}`) ? t(`errors.${res.error}`) : t("errors.unknown"));
    } catch {
      setError(t("errors.unknown"));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="flex flex-col gap-2 sm:col-span-2">
      <span className="text-[14px] font-medium">{t("label")}</span>
      <div className="flex flex-wrap items-center gap-3">
        <ClinicMark slug={slug} logoKey={logoKey} nameAr={nameAr} size={56} className="border border-line" />
        <label className="cursor-pointer rounded-button border border-line-strong px-4 py-2 font-medium hover:bg-surface-2">
          {busy ? t("uploading") : logoKey ? t("replace") : t("upload")}
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="sr-only"
            disabled={busy}
            onChange={(e) => {
              void pick(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
        </label>
        {logoKey && (
          <button
            type="button"
            disabled={busy}
            className="text-[14px] text-red-text-2 hover:underline"
            onClick={async () => {
              setBusy(true);
              await removeLogoAction();
              setBusy(false);
              router.refresh();
            }}
          >
            {t("remove")}
          </button>
        )}
      </div>
      <p className="text-[13px] text-muted">{t("hint")}</p>
      {editing && (
        <LogoEditor
          image={editing}
          onCancel={() => {
            editing.close();
            setEditing(null);
          }}
          onDone={(canvas) => void upload(canvas)}
        />
      )}
      {error && (
        <p role="alert" className="text-[14px] text-red-text-2">
          {error}
        </p>
      )}
    </div>
  );
}

export function ClinicForm({ initial }: { initial: Initial }) {
  const t = useTranslations("Settings.clinic");
  const locale = useLocale();
  const ratio = (hex: string) =>
    new Intl.NumberFormat(locale === "ar" ? "ar-JO" : "en", {
      maximumFractionDigits: 1,
      minimumFractionDigits: 1,
    }).format(contrastWithWhite(hex));
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [f, setF] = useState({
    nameAr: initial.nameAr,
    nameEn: initial.nameEn ?? "",
    brandColor: initial.brandColor,
    address: initial.address ?? "",
    mapUrl: initial.mapUrl ?? "",
    phone: initial.phone ?? "",
  });
  const set = (k: keyof typeof f, v: string) => {
    setSaved(false);
    setF((p) => ({ ...p, [k]: v }));
  };
  const derived = deriveBrand(f.brandColor);
  // The logo's own colours, offered first. Read from the saved logo on load, or from a new one as it is uploaded.
  const [logoColours, setLogoColours] = useState<string[]>([]);
  const [fromLogo, setFromLogo] = useState(false);
  useEffect(() => {
    if (!initial.logoKey) return;
    const img = new Image();
    img.onload = () => {
      const colours = paletteFromImage(img);
      setLogoColours((c) => (c.length ? c : colours));
      // Still on TebbDesk's default colour: suggest the logo's own straight away (saved only when they press Save).
      if (colours[0] && initial.brandColor.toUpperCase() === DEFAULT_BRAND) {
        setF((p) => (p.brandColor.toUpperCase() === DEFAULT_BRAND ? { ...p, brandColor: colours[0] } : p));
        setFromLogo(true);
      }
    };
    img.src = logoUrl(initial.slug, initial.logoKey);
  }, [initial.slug, initial.logoKey, initial.brandColor]);
  // A removed logo's colours stop being offered.
  const shownColours = initial.logoKey ? logoColours : [];
  const swatch = (c: string) => (
    <button
      key={c}
      type="button"
      aria-label={c}
      aria-pressed={f.brandColor.toLowerCase() === c.toLowerCase()}
      onClick={() => {
        setFromLogo(false);
        set("brandColor", c);
      }}
      style={{ backgroundColor: c }}
      className="size-11 shrink-0 rounded-full ring-offset-2 aria-pressed:ring-2 aria-pressed:ring-ink"
    />
  );
  return (
    <form
      className="flex flex-col gap-6"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        start(async () => {
          const res = await saveIdentityAction({
            ...f,
            nameEn: f.nameEn || null,
            address: f.address || null,
            mapUrl: f.mapUrl || null,
            phone: f.phone || null,
          });
          if (res.ok) {
            setSaved(true);
            router.refresh();
          } else {
            setError(t.has(`errors.${res.error}`) ? t(`errors.${res.error}`) : t("errors.invalid"));
          }
        });
      }}
    >
      <section className="grid gap-4 sm:grid-cols-2">
        <h2 className="text-[16px] font-semibold sm:col-span-2">{t("identity")}</h2>
        <label className="flex flex-col gap-1">
          <span className="text-[14px] font-medium">{t("nameAr")}</span>
          <input
            required
            value={f.nameAr}
            onChange={(e) => set("nameAr", e.target.value)}
            className={field}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-[14px] font-medium">{t("nameEn")}</span>
          <input
            dir="ltr"
            value={f.nameEn}
            onChange={(e) => set("nameEn", e.target.value)}
            className={field}
          />
        </label>
      </section>

      <section className="grid gap-4 sm:grid-cols-2">
        <h2 className="text-[16px] font-semibold sm:col-span-2">{t("branch")}</h2>
        <label className="flex flex-col gap-1 sm:col-span-2">
          <span className="text-[14px] font-medium">{t("address")}</span>
          <input value={f.address} onChange={(e) => set("address", e.target.value)} className={field} />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-[14px] font-medium">{t("phone")}</span>
          <input
            inputMode="tel"
            dir="ltr"
            value={f.phone}
            onChange={(e) => set("phone", e.target.value)}
            className={field}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-[14px] font-medium">{t("mapUrl")}</span>
          <input
            dir="ltr"
            placeholder="https://"
            value={f.mapUrl}
            onChange={(e) => set("mapUrl", e.target.value)}
            className={field}
          />
        </label>
      </section>
      <section className="grid gap-4 sm:grid-cols-2">
        {" "}
        <LogoPicker
          slug={initial.slug}
          logoKey={initial.logoKey}
          nameAr={f.nameAr}
          onPalette={(colours) => {
            setLogoColours(colours);
            if (colours[0]) {
              set("brandColor", colours[0]);
              setFromLogo(true);
            }
          }}
        />
        <div className="flex flex-col gap-2 sm:col-span-2">
          <span className="text-[14px] font-medium">{t("color")}</span>
          {shownColours.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="w-full text-[13px] text-muted">{t("colorFromLogo")}</span>
              {shownColours.map(swatch)}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            {shownColours.length > 0 && (
              <span className="w-full text-[13px] text-muted">{t("colorOthers")}</span>
            )}
            {PRESETS.filter((c) => !shownColours.includes(c)).map(swatch)}
          </div>
          <details>
            <summary className="cursor-pointer py-2">{t("advanced")}</summary>{" "}
            <ColourTools
              value={f.brandColor}
              logoSrc={initial.logoKey ? logoUrl(initial.slug, initial.logoKey) : null}
              onPick={(hex) => {
                setFromLogo(false);
                set("brandColor", hex);
              }}
            />
          </details>
          {fromLogo && <p className="text-[13px] font-medium text-ink">{t("colorPicked")}</p>}
          <p className="text-[13px] text-muted">
            {derived.fellBack
              ? t("colorFallback")
              : derived.adjusted
                ? t("colorDarkened", { ratio: ratio(derived.brand) })
                : t("colorOk", { ratio: ratio(derived.brand) })}
          </p>
          <div
            style={brandStyle(f.brandColor)}
            className="flex flex-wrap items-center gap-3 rounded-card border border-line bg-brand-tint p-4"
          >
            <span className="inline-flex size-9 items-center justify-center rounded-control bg-brand text-[17px] font-semibold text-white">
              {f.nameAr.replace(/^عيادة\s+/, "").charAt(0) || "ط"}
            </span>
            <span className="font-medium">{f.nameAr}</span>
            <span className="ms-auto rounded-button bg-brand px-4 py-2 font-medium text-white">
              {t("preview")}
            </span>
          </div>
        </div>
      </section>

      <Link className="text-brand underline" href="/settings/booking">
        {t("booking")}
      </Link>

      {error && (
        <p role="alert" className="text-[14px] text-red-text-2">
          {error}
        </p>
      )}
      <div className="flex items-center gap-3">
        <button
          type="submit"
          disabled={pending}
          className="rounded-button bg-brand px-5 py-2 font-medium text-white hover:bg-brand-hover disabled:opacity-50"
        >
          {t("save")}
        </button>
        {saved && (
          <span role="status" className="text-[14px] text-good-text">
            {t("saved")}
          </span>
        )}
      </div>
    </form>
  );
}
