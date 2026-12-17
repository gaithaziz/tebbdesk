"use client";

import { useLocale, useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";

/** Trades the ticket for a session on this host; rejects when there is none or it's refused. */
async function enter(ticket: string): Promise<void> {
  if (!ticket) throw new Error("no ticket");
  const res = await fetch("/api/auth/support/enter", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
    body: JSON.stringify({ ticket }),
  });
  if (!res.ok) throw new Error("refused");
}

/**
 * Reads the one-use ticket from the address fragment, removes it from the address bar and history straight away,
 * then trades it on this host for a read-only support session and goes to the clinic's home page.
 */
export function SupportEnter() {
  const t = useTranslations("SupportEnter");
  const [failed, setFailed] = useState(false);
  const locale = useLocale();
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const ticket = window.location.hash.slice(1);
    window.history.replaceState(null, "", window.location.pathname);
    enter(ticket)
      .then(() => window.location.replace(locale === "en" ? "/en" : "/"))
      .catch(() => setFailed(true));
  }, [locale]);

  return (
    <div className="flex flex-col gap-3">
      <h1 className="text-[22px] font-semibold">{t("title")}</h1>
      {failed ? (
        <p role="alert" className="text-red-text-2">
          {t("expired")}
        </p>
      ) : (
        <p className="text-muted" aria-live="polite">
          {t("entering")}
        </p>
      )}
    </div>
  );
}
