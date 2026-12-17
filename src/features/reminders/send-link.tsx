"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "@/i18n/navigation";
import { manualReminderAction } from "./actions";

export function SendLink({
  id,
  startsAt,
  label,
  className,
}: {
  id: string;
  startsAt: string;
  label: string;
  className: string;
}) {
  const router = useRouter();
  const t = useTranslations("Reminders");
  const [state, setState] = useState<"ready" | "busy" | "confirm" | "stale">("ready");
  async function act(confirm: boolean) {
    const popup = confirm ? null : window.open("about:blank", "_blank");
    if (!confirm && !popup) {
      setState("stale");
      return;
    }
    if (popup) popup.opener = null;
    setState("busy");
    try {
      const res = await manualReminderAction({ id, startsAt }, confirm);
      if (res.ok && confirm) {
        router.refresh();
        return;
      }
      if (res.ok && "href" in res && popup && !popup.closed) {
        popup.location.replace(res.href);
        setState("confirm");
        return;
      }
    } catch {
      // Fail closed. Never infer a send from navigation or a disconnected client.
    }
    popup?.close();
    setState("stale");
    router.refresh();
  }
  if (state === "stale")
    return (
      <p role="alert" className="col-span-full text-red-text">
        {t("stale")}
      </p>
    );
  return state === "confirm" ? (
    <div className="max-sm:col-span-2 flex flex-wrap gap-2">
      <button type="button" className={className} onClick={() => act(true)}>
        {t("markSent")}
      </button>
      <button type="button" className="min-h-11 underline" onClick={() => setState("ready")}>
        {t("leavePending")}
      </button>
    </div>
  ) : (
    <button type="button" className={className} disabled={state === "busy"} onClick={() => act(false)}>
      {label}
    </button>
  );
}
