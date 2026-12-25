"use client";

import { useEffect, useRef, useTransition } from "react";
import { useRouter } from "@/i18n/navigation";

/** The patients list filters while typing. Without scripts it is still a plain search form. */
export function ListSearch({
  q,
  doctor,
  placeholder,
  label,
}: {
  q: string;
  doctor?: string;
  placeholder: string;
  label: string;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const input = useRef<HTMLInputElement>(null);
  const sent = useRef(q);
  useEffect(() => () => clearTimeout(timer.current), []);
  // The address changed some other way (back, a cleared filter): show what is really being searched.
  useEffect(() => {
    if (q !== sent.current && input.current) {
      input.current.value = q;
      sent.current = q;
    }
  }, [q]);

  function search(value: string) {
    clearTimeout(timer.current);
    const next = value.trim();
    if (next === sent.current) return;
    sent.current = next;
    const params = new URLSearchParams();
    if (next) params.set("q", next);
    if (doctor) params.set("doctor", doctor);
    start(() => router.replace(params.size ? `/patients?${params}` : "/patients", { scroll: false }));
  }

  return (
    <form
      action="/patients"
      role="search"
      aria-busy={pending}
      className="flex min-w-0 flex-1 sm:flex-none"
      onSubmit={(e) => {
        e.preventDefault();
        search(input.current?.value ?? "");
      }}
    >
      {doctor && <input type="hidden" name="doctor" value={doctor} />}
      <input
        ref={input}
        type="search"
        name="q"
        defaultValue={q}
        maxLength={100}
        autoComplete="off"
        onChange={(e) => {
          const { value } = e.target;
          clearTimeout(timer.current);
          timer.current = setTimeout(() => search(value), 300);
        }}
        placeholder={placeholder}
        aria-label={label}
        className="w-full min-w-0 rounded-button border border-line-strong px-3 py-2 text-start focus:border-brand sm:w-72"
      />
    </form>
  );
}
