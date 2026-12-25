"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { Icon } from "@/components/ui/icons";
import { Link } from "@/i18n/navigation";
import { matches } from "@/lib/fold";
import { SETTINGS_GROUPS, settingsText, type SettingsKey } from "./pages";

/** The settings index with a filter: the titles and the hints under them are both searched. */
export function SettingsIndex({ keys }: { keys: SettingsKey[] }) {
  const t = useTranslations("Settings");
  const [q, setQ] = useState("");
  const groups = SETTINGS_GROUPS.map(({ group, keys: all }) => ({
    group,
    rows: all
      .filter((key) => keys.includes(key))
      .map((key) => ({
        key,
        title: t(`${settingsText(key)}.title`),
        hint: t(`${settingsText(key)}.hint`),
      }))
      .filter((row) => matches(`${row.title} ${row.hint}`, q)),
  })).filter((g) => g.rows.length > 0);
  return (
    <>
      <input
        type="search"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder={t("search")}
        aria-label={t("search")}
        className="mb-6 w-full rounded-button border border-line-strong bg-surface px-3 py-2.5 focus:border-brand sm:max-w-sm"
      />
      <p role="status" className={groups.length ? "sr-only" : "text-muted"}>
        {groups.length ? "" : t("searchNone")}
      </p>
      <div className="flex flex-col gap-8">
        {groups.map(({ group, rows }) => (
          <section key={group} aria-labelledby={`settings-${group}`}>
            <h2 id={`settings-${group}`} className="mb-2 text-[14px] font-medium text-muted">
              {t(`groups.${group}`)}
            </h2>
            <ul className="divide-y divide-line-soft rounded-card border border-line bg-surface">
              {rows.map(({ key, title, hint }) => (
                <li key={key}>
                  <Link
                    href={`/settings/${key}`}
                    className="flex min-h-16 items-center justify-between gap-4 px-4 py-3 hover:bg-surface-3"
                  >
                    <span>
                      <span className="block text-[16px] font-medium">{title}</span>
                      <span className="block text-[14px] text-muted">{hint}</span>
                    </span>
                    <Icon name="forward" size={18} className="text-muted" />
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </>
  );
}
