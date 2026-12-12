"use client";

import { useEffect, useState, useTransition } from "react";

export type ToastInput = {
  message: string;
  /** One button, e.g. undo. Returns an error message to show instead of closing, or null when it worked. */
  action?: { label: string; run: () => Promise<string | null> };
};

const EVENT = "app:toast";
const SHOW_MS = 8000;

/** Shows a short message at the bottom of the screen. Works from any client component inside the staff shell. */
export function showToast(toast: ToastInput) {
  window.dispatchEvent(new CustomEvent<ToastInput>(EVENT, { detail: toast }));
}

/** Rendered once by the staff shell, so a toast outlives the row whose button raised it. */
export function Toaster({ closeLabel }: { closeLabel: string }) {
  const [toast, setToast] = useState<(ToastInput & { id: number }) | null>(null);
  const [held, setHeld] = useState(false);
  const [pending, start] = useTransition();

  useEffect(() => {
    const onToast = (e: Event) => setToast({ ...(e as CustomEvent<ToastInput>).detail, id: Date.now() });
    window.addEventListener(EVENT, onToast);
    return () => window.removeEventListener(EVENT, onToast);
  }, []);

  // Stays while the pointer or focus is on it, so there is time to reach the button.
  useEffect(() => {
    if (!toast || held || pending) return;
    const timer = setTimeout(() => setToast(null), SHOW_MS);
    return () => clearTimeout(timer);
  }, [toast, held, pending]);

  return (
    <div
      role="status"
      className="pointer-events-none fixed inset-x-4 bottom-[calc(env(safe-area-inset-bottom)+5rem)] z-50 flex justify-center md:bottom-6 print:hidden"
    >
      {toast && (
        <div
          onPointerEnter={() => setHeld(true)}
          onPointerLeave={() => setHeld(false)}
          onFocus={() => setHeld(true)}
          onBlur={() => setHeld(false)}
          className="pointer-events-auto flex min-h-12 max-w-full items-center gap-2 rounded-button bg-solid py-1.5 ps-4 pe-1.5 text-[15px] text-white shadow-[0_24px_60px_rgba(0,0,0,.18)]"
        >
          <span className="min-w-0">{toast.message}</span>
          {toast.action && (
            <button
              type="button"
              disabled={pending}
              onClick={() =>
                start(async () => {
                  const problem = await toast.action!.run();
                  setHeld(false);
                  setToast(problem ? { id: Date.now(), message: problem } : null);
                })
              }
              className="min-h-9 shrink-0 rounded-control px-3 font-semibold underline underline-offset-4 hover:bg-white/15 disabled:opacity-60"
            >
              {toast.action.label}
            </button>
          )}
          <button
            type="button"
            aria-label={closeLabel}
            onClick={() => {
              setHeld(false);
              setToast(null);
            }}
            className="inline-flex size-9 shrink-0 items-center justify-center rounded-control text-[18px] hover:bg-white/15"
          >
            ×
          </button>
        </div>
      )}
    </div>
  );
}
