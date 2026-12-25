"use client";

import { useLocale } from "next-intl";
import { useState, type ComponentProps } from "react";
import type { Locale } from "@/i18n/routing";
import { formatDate } from "@/lib/format";
import { isDateKey } from "@/lib/tz";

/**
 * A date field that also shows the chosen date the way the app writes dates (day/month/year, in the screen's digits).
 * The browser's own field follows the computer's language, so 04/12 can read as April there.
 */
export function DateInput({ className = "", onChange, ...props }: Omit<ComponentProps<"input">, "type">) {
  const locale = useLocale() as Locale;
  const [typed, setTyped] = useState(String(props.defaultValue ?? ""));
  const value = props.value === undefined ? typed : String(props.value);
  return (
    <>
      <input
        {...props}
        type="date"
        className={className}
        onChange={(e) => {
          setTyped(e.target.value);
          onChange?.(e);
        }}
      />
      {/* Hidden from the field's name: a screen reader already reads the value. */}
      <span aria-hidden className="num text-[13px] text-muted empty:hidden">
        {isDateKey(value) ? formatDate(new Date(`${value}T12:00:00Z`), locale) : ""}
      </span>
    </>
  );
}
