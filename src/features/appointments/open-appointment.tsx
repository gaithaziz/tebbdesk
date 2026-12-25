"use client";

import { useTranslations } from "next-intl";
import { useRef, useState, useTransition, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { getAppointmentAction } from "./actions";
import { AppointmentDetails } from "./appointment-dialog";

type Loaded = Extract<Awaited<ReturnType<typeof getAppointmentAction>>, { ok: true }>;

/**
 * An appointment in any list (the week, a patient's visits) that opens the calendar's own window to confirm, move or
 * cancel it. The visit is loaded when it is opened, with the same permission checks as the calendar.
 */
export function OpenAppointment({
  id,
  canManage,
  canConfirm,
  className,
  children,
}: {
  id: string;
  canManage: boolean;
  canConfirm: boolean;
  className: string;
  children: ReactNode;
}) {
  const t = useTranslations("Appointments");
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button
        ref={trigger}
        type="button"
        aria-haspopup="dialog"
        aria-busy={pending}
        disabled={pending}
        className={className}
        onClick={() =>
          start(async () => {
            const res = await getAppointmentAction(id).catch(() => null);
            if (res?.ok) {
              setError(null);
              setLoaded(res);
            } else {
              const code = res?.error ?? "unknown";
              setError(t.has(`errors.${code}`) ? t(`errors.${code}`) : t("errors.unknown"));
            }
          })
        }
      >
        {children}
      </button>
      {error && (
        <p role="alert" className="pb-2 text-[13px] text-red-text-2">
          {error}
        </p>
      )}
      {loaded &&
        createPortal(
          <AppointmentDetails
            appt={loaded.appointment}
            rooms={loaded.rooms}
            practitioners={loaded.practitioners}
            canManage={canManage}
            canConfirm={canConfirm}
            onClose={() => {
              setLoaded(null);
              trigger.current?.focus();
            }}
          />,
          document.body,
        )}
    </>
  );
}
