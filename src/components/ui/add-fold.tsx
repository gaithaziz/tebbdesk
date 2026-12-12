"use client";

import { useId, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Icon } from "./icons";

/**
 * An entry form behind its «+» button, so a tab opens on what is already recorded, not on an empty form. Closing only
 * hides the form: whatever was typed is still there when it opens again.
 */
export function AddFold({
  label,
  children,
  defaultOpen = false,
  open: controlled,
  onOpenChange,
}: {
  label: string;
  children: ReactNode;
  defaultOpen?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const t = useTranslations("FoldedList");
  const id = useId();
  const [own, setOwn] = useState(defaultOpen);
  const open = controlled ?? own;
  return (
    <div className="print:hidden">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => {
          setOwn(!open);
          onOpenChange?.(!open);
        }}
        className={
          open
            ? "mb-3 text-[14px] font-medium text-muted hover:text-ink"
            : "inline-flex min-h-11 items-center gap-2 rounded-button bg-brand px-4 font-medium text-white hover:bg-brand-hover"
        }
      >
        {open ? (
          t("closeForm")
        ) : (
          <>
            <Icon name="plus" size={16} />
            {label}
          </>
        )}
      </button>
      <div id={id} hidden={!open}>
        {children}
      </div>
    </div>
  );
}
