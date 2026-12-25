"use client";

import { useLocale, useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState } from "react";
import { Icon } from "@/components/ui/icons";
import { searchPatientsAction } from "@/features/appointments/actions";
import type { Destination } from "@/features/staff/destinations";
import { useRouter } from "@/i18n/navigation";
import type { Locale } from "@/i18n/routing";
import { canSearch, matches } from "@/lib/fold";
import { formatFileNo, formatPhone } from "@/lib/format";
import { currentScreen, patientHref } from "@/lib/return-to";

type Hit = Extract<Awaited<ReturnType<typeof searchPatientsAction>>, { ok: true }>["hits"][number];

/** `/` puts the cursor in the search that is on screen. */
export function SearchShortcut({ selector }: { selector: string }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const typing = el && (el.matches?.("input,textarea,select") || el.isContentEditable);
      if (e.key !== "/" || typing || e.metaKey || e.ctrlKey) return;
      const target = [...document.querySelectorAll<HTMLInputElement>(selector)].find((x) => x.offsetParent);
      if (!target) return;
      e.preventDefault();
      target.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selector]);
  return null;
}

/**
 * One search for everything a person may open: patients by name or phone, and screens by name. A patient opens on the
 * record for whoever may read it, on the side panel for the desk; both know the way back.
 */
export function QuickSearch({
  patients,
  destinations,
  onOpen,
  autoFocus = false,
}: {
  /** May look patients up; the accountant searches screens only. */
  patients: boolean;
  destinations: Destination[];
  /** Called when something was chosen (closes the phone window). */
  onOpen?: () => void;
  autoFocus?: boolean;
}) {
  const tp = useTranslations("Patients");
  const locale = useLocale() as Locale;
  const t = useTranslations("QuickSearch");
  const router = useRouter();
  const listId = useId();
  const input = useRef<HTMLInputElement>(null);
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Hit[]>([]);
  const [state, setState] = useState<"idle" | "done" | "error">("idle");
  const [at, setAt] = useState(0);

  const active = canSearch(q);
  useEffect(() => {
    if (!patients || !canSearch(q)) return;
    let current = true;
    const handle = setTimeout(async () => {
      const res = await searchPatientsAction(q).catch(() => null);
      if (!current) return;
      if (res?.ok) setHits(res.hits);
      setState(res?.ok ? "done" : "error");
    }, 250);
    return () => {
      current = false;
      clearTimeout(handle);
    };
  }, [q, patients]);

  const screens = active
    ? destinations.filter((d) => matches(`${d.label} ${d.hint ?? ""}`, q)).slice(0, 5)
    : [];
  const options = [
    ...hits.map((hit) => ({ kind: "patient" as const, key: hit.id, hit })),
    ...screens.map((screen) => ({ kind: "screen" as const, key: screen.href, screen })),
  ];
  const settled = !patients || state !== "idle";

  function clear() {
    setQ("");
    setHits([]);
    setState("idle");
    setAt(0);
  }
  function open(option: (typeof options)[number]) {
    const href =
      option.kind === "patient"
        ? patientHref(option.hit.id, { record: option.hit.opensRecord, back: currentScreen() })
        : option.screen.href;
    clear();
    onOpen?.();
    router.push(href);
  }

  return (
    <div className="relative">
      <input
        ref={input}
        type="search"
        role="combobox"
        data-quick-search
        aria-expanded={active && (settled || options.length > 0)}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={options[at] ? `${listId}-${at}` : undefined}
        value={q}
        autoFocus={autoFocus}
        maxLength={100}
        onChange={(e) => {
          setQ(e.target.value);
          setState("idle");
          setHits([]);
          setAt(0);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            if (options.length)
              setAt((i) => (i + (e.key === "ArrowDown" ? 1 : -1) + options.length) % options.length);
          }
          // Wait for the patients before Enter picks a screen that only happens to match.
          if (e.key === "Enter" && settled && options[at]) open(options[at]);
          if (e.key === "Escape" && q) {
            e.preventDefault();
            clear();
          }
        }}
        placeholder={t(patients ? "placeholder" : "placeholderScreens")}
        aria-label={t(patients ? "label" : "placeholderScreens")}
        autoComplete="off"
        className="h-11 w-full rounded-button border border-line-strong bg-surface-3 px-3 text-[14px] focus:border-brand focus:bg-surface md:h-10"
      />
      <div role="status" className="sr-only">
        {active && settled && options.length === 0 ? t("none") : ""}
      </div>
      {active && (settled || options.length > 0) && (
        <div className="absolute inset-x-0 top-full z-20 mt-1 max-h-[min(24rem,60dvh)] overflow-y-auto rounded-card border border-line bg-surface shadow-[0_12px_32px_rgba(0,0,0,.12)]">
          {state === "error" && (
            <p role="alert" className="px-3 py-3 text-[14px] text-red-text-2">
              {t("failed")}
            </p>
          )}
          {settled && state !== "error" && options.length === 0 && (
            <p className="px-3 py-3 text-[14px] text-muted">{t("none")}</p>
          )}
          <ul id={listId} role="listbox" aria-label={t("results")}>
            {options.map((o, i) => (
              <li
                key={o.key}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === at}
                onMouseDown={(e) => e.preventDefault()}
                onMouseMove={() => at !== i && setAt(i)}
                onClick={() => open(o)}
                className={`cursor-pointer px-3 py-2.5 ${i === at ? "bg-surface-2" : ""}`}
              >
                {o.kind === "patient" ? (
                  <>
                    <span className="flex items-center gap-2">
                      <span className="truncate text-[15px] font-medium">
                        {locale === "en" && o.hit.nameEn ? o.hit.nameEn : o.hit.nameAr}
                      </span>
                      {o.hit.allergies.length > 0 && (
                        <span className="shrink-0 text-sm text-red-text">
                          {tp("allergyChip", { list: o.hit.allergies.join("، ") })}
                        </span>
                      )}
                    </span>
                    <span className="num block text-[13px] text-muted">
                      <bdi dir="ltr">{formatPhone(o.hit.phone)}</bdi> · {tp("fileNo")}{" "}
                      {formatFileNo(o.hit.fileNo, locale)}
                    </span>
                  </>
                ) : (
                  <>
                    <span className="block text-[15px] font-medium">{o.screen.label}</span>
                    {o.screen.hint && (
                      <span className="block truncate text-[13px] text-muted">{o.screen.hint}</span>
                    )}
                  </>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/** The phone's search: a button in the top bar that opens the same search over the page. */
export function PhoneSearch(props: { patients: boolean; destinations: Destination[] }) {
  const t = useTranslations("QuickSearch");
  const tShell = useTranslations("Shell");
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-label={t("open")}
        onClick={() => {
          setOpen(true);
          dialog.current?.showModal();
        }}
        className="inline-flex size-11 items-center justify-center rounded-button text-ink-2 hover:bg-surface-2"
      >
        <Icon name="search" size={20} />
      </button>
      <dialog
        ref={dialog}
        aria-label={t("open")}
        onClose={() => setOpen(false)}
        onClick={(e) => e.target === e.currentTarget && dialog.current?.close()}
        className="m-0 h-dvh max-h-none w-full max-w-none bg-transparent p-0 text-ink backdrop:bg-black/30"
      >
        <div className="flex items-center gap-2 border-b border-line bg-surface px-4 pt-[max(env(safe-area-inset-top),0.625rem)] pb-2.5">
          <div className="min-w-0 flex-1">
            {open && <QuickSearch {...props} autoFocus onOpen={() => dialog.current?.close()} />}
          </div>
          <button
            type="button"
            onClick={() => dialog.current?.close()}
            className="min-h-11 rounded-button px-2 text-[14px] text-muted"
          >
            {tShell("close")}
          </button>
        </div>
      </dialog>
    </>
  );
}
