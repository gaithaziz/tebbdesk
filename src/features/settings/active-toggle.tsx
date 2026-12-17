"use client";

import { useTranslations } from "next-intl";
import { useTransition, useState } from "react";
import { useRouter } from "@/i18n/navigation";
import { setServiceActiveAction } from "./actions";

export function ActiveToggle({ id, active, onSaved }: { id: string; active: boolean; onSaved?: () => void }) {
  const t = useTranslations("Settings.services");
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [failed, setFailed] = useState(false);
  return (
    <>
      <button
        type="button"
        disabled={pending}
        onClick={() =>
          startTransition(async () => {
            setFailed(false);
            try {
              const result = await setServiceActiveAction({ id, active: !active });
              if (!result.ok) {
                setFailed(true);
                return;
              }
              onSaved?.();
            } catch {
              setFailed(true);
              return;
            }
            router.refresh();
          })
        }
        className="rounded-control px-2.5 py-1 text-[14px] text-muted hover:bg-surface-2 hover:text-ink disabled:opacity-60"
      >
        {active ? t("deactivate") : t("activate")}
      </button>
      {failed && (
        <span role="alert" className="text-red-text">
          {t("toggleError")}
        </span>
      )}
    </>
  );
}
