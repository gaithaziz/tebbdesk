/**
 * «Back to where you were» for the patient panel and the record. The way back travels in the address as `back=…`, so it
 * is untrusted: only paths of these staff screens are accepted, never another site or an action.
 */
const SCREENS = [
  { path: "/", key: "today" },
  { path: "/calendar", key: "calendar" },
  { path: "/patients", key: "patients" },
  { path: "/finance/debts", key: "balances" },
  { path: "/finance", key: "finance" },
] as const;

export type ReturnKey = (typeof SCREENS)[number]["key"];
export type ReturnTo = { href: string; key: ReturnKey };

export function safeReturn(raw: unknown): ReturnTo | null {
  if (typeof raw !== "string" || raw.length > 300 || !/^\/(?![/\\])[^\\\s#]*$/.test(raw)) return null;
  const [path, query = ""] = raw.split("?", 2);
  const screen = SCREENS.find((s) => s.path === path);
  if (!screen) return null;
  const params = new URLSearchParams(query);
  params.delete("back");
  // Closing a panel must not open another one.
  params.delete("p");
  const qs = params.toString();
  return { href: qs ? `${path}?${qs}` : path, key: screen.key };
}

/** A patient's panel or record, remembering the screen it was opened from. The plain patients list needs no reminder. */
export function patientHref(id: string, opts: { record?: boolean; back?: string | null } = {}): string {
  const back = opts.back && opts.back !== "/patients" ? safeReturn(opts.back)?.href : null;
  const params = new URLSearchParams();
  if (!opts.record) params.set("p", id);
  if (back) params.set("back", back);
  const qs = params.toString();
  return `${opts.record ? `/patients/${id}` : "/patients"}${qs ? `?${qs}` : ""}`;
}

/** The screen the browser is on, without the language prefix. Call it in an event or once a window is open. */
export function currentScreen(): string {
  const path = window.location.pathname.replace(/^\/en(?=\/|$)/, "") || "/";
  return path + window.location.search;
}
