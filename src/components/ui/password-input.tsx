"use client";

import { useTranslations } from "next-intl";
import { useState, type InputHTMLAttributes } from "react";

/** A password field with a button that shows what was typed. */
export function PasswordInput({ className = "", ...props }: InputHTMLAttributes<HTMLInputElement>) {
  const t = useTranslations("PasswordInput");
  const [shown, setShown] = useState(false);
  return (
    // Passwords are typed left to right, so the button sits at the right in both languages.
    <span dir="ltr" className="relative block w-full">
      <input {...props} type={shown ? "text" : "password"} className={`${className} w-full pe-16`} />
      <button
        type="button"
        aria-pressed={shown}
        onClick={() => setShown(!shown)}
        className="absolute inset-y-0 end-0 rounded-button px-3 text-[13px] text-muted hover:text-brand"
      >
        {t(shown ? "hide" : "show")}
      </button>
    </span>
  );
}
