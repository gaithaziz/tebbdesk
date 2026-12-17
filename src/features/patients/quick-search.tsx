"use client";

import { useLocale, useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { searchPatientsAction } from "@/features/appointments/actions";
import type { PatientHit } from "@/features/appointments/service";
import { useRouter } from "@/i18n/navigation";
import type { Locale } from "@/i18n/routing";
import { formatFileNo, formatPhone } from "@/lib/format";

/** Find a patient from anywhere: type a name or phone (last 9 digits), or press `/`. */
export function QuickSearch({ directory = false }: { directory?: boolean }) {
  const tp = useTranslations("Patients");
  const locale = useLocale() as Locale;
  const t = useTranslations("QuickSearch");
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<PatientHit[]>([]);
  const [searched, setSearched] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const typing =
        el &&
        (el.tagName === "INPUT" ||
          el.tagName === "TEXTAREA" ||
          el.tagName === "SELECT" ||
          el.isContentEditable);
      const target = directory
        ? document.querySelector<HTMLInputElement>('form[role="search"] input[type="search"]')
        : input.current;
      if (e.key === "/" && !typing && !e.metaKey && !e.ctrlKey && target?.offsetParent) {
        e.preventDefault();
        target.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [directory]);

  useEffect(() => {
    if (q.trim().length < 2) return;
    let current = true;
    const handle = setTimeout(async () => {
      const res = await searchPatientsAction(q);
      if (!current) return;
      if (res.ok && "hits" in res) setHits(res.hits);
      setSearched(true);
    }, 250);
    return () => {
      current = false;
      clearTimeout(handle);
    };
  }, [q]);

  function open(id: string) {
    setQ("");
    setHits([]);
    setSearched(false);
    router.push(`/patients?p=${id}`);
  }

  const active = q.trim().length >= 2;
  if (directory) return null;
  return (
    <div className="relative">
      <input
        ref={input}
        type="search"
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setSearched(false);
          setHits([]);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && hits[0]) open(hits[0].id);
          if (e.key === "Escape") {
            setQ("");
            input.current?.blur();
          }
        }}
        placeholder={t("placeholder")}
        aria-label={t("label")}
        autoComplete="off"
        className="h-10 w-full rounded-button border border-line-strong bg-surface-3 px-3 text-[14px] focus:border-brand focus:bg-surface"
      />
      {active && searched && (
        <ul className="absolute inset-x-0 top-full z-20 mt-1 max-h-72 overflow-y-auto rounded-card border border-line bg-surface shadow-[0_12px_32px_rgba(0,0,0,.12)]">
          {hits.length === 0 && <li className="px-3 py-3 text-[14px] text-muted">{t("none")}</li>}
          {hits.map((h) => (
            <li key={h.id}>
              <button
                type="button"
                onClick={() => open(h.id)}
                className="flex w-full flex-col items-start gap-0.5 px-3 py-2 text-start hover:bg-surface-3"
              >
                <span className="flex w-full items-center gap-2">
                  <span className="truncate text-[15px] font-medium">{h.nameAr}</span>
                  {h.allergies.length > 0 && (
                    <span className="text-red-text text-sm">
                      {tp("allergyChip", { list: h.allergies.join("، ") })}
                    </span>
                  )}
                </span>
                <span dir="ltr" className="num text-[13px] text-muted">
                  {formatPhone(h.phone)} · {tp("fileNo")} {formatFileNo(h.fileNo, locale)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
