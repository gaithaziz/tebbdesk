"use client";

import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { showToast } from "@/components/ui/toast";
import { flowAction, undoFlowAction } from "@/features/appointments/actions";
import { useRouter } from "@/i18n/navigation";

export type FlowKind = "arrive" | "call_in" | "end_session";

/** The status each step leads to: what an undo takes back. */
const LEADS_TO = { arrive: "arrived", call_in: "in_session", end_session: "completed" } as const;

/** The card's forward action. Server action, then a refresh (no full page reload) and a toast that can undo it. */
export function FlowButton({
  id,
  kind,
  name,
  className,
}: {
  id: string;
  kind: FlowKind;
  /** The patient, so the toast says whose step it was. */
  name: string;
  className: string;
}) {
  const t = useTranslations("Today");
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <>
      <button
        type="button"
        disabled={pending}
        className={className}
        onClick={() =>
          startTransition(async () => {
            const res = await flowAction(id, kind);
            if (!res.ok) return setError(t(`errors.${res.error}`));
            setError(null);
            router.refresh();
            showToast({
              message: t(`done_${kind}`, { name }),
              action: {
                label: t("undo"),
                run: async () => {
                  const back = await undoFlowAction(id, LEADS_TO[kind]);
                  router.refresh();
                  return back.ok ? null : t(`errors.${back.error}`);
                },
              },
            });
          })
        }
      >
        {t(`actions.${kind}`)}
      </button>
      {error && (
        <span role="alert" className="block text-[13px] text-red-text-2">
          {error}
        </span>
      )}
    </>
  );
}
