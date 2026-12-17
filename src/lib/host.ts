/**
 * Which part of TebbDesk a request is for, from its Host header (docs/ARCHITECTURE.md › Multi-tenancy).
 *   smile.app.tebbdesk.com  → clinic "smile"
 *   admin.app.tebbdesk.com  → super-admin
 *   app.tebbdesk.com  → root (marketing / sign-in)
 * Locally, *.localhost works in browsers: smile.localhost:3000.
 */
export type HostTarget =
  { kind: "clinic"; slug: string } | { kind: "admin" } | { kind: "root" } | { kind: "unknown" };

const RESERVED = new Set(["www", "admin", "api", "app", "mail", "staging", "static", "book"]);
const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;

const stripPort = (h: string) => h.trim().toLowerCase().replace(/:\d+$/, "");

export function isValidClinicSlug(slug: string): boolean {
  return SLUG_RE.test(slug) && !RESERVED.has(slug);
}

export function parseHost(host: string | null | undefined, baseDomain: string): HostTarget {
  if (!host) return { kind: "unknown" };
  const h = stripPort(host);
  const base = stripPort(baseDomain);
  if (h === base || h === `www.${base}`) return { kind: "root" };
  if (!h.endsWith(`.${base}`)) return { kind: "unknown" };
  const sub = h.slice(0, -(base.length + 1));
  if (sub === "admin") return { kind: "admin" };
  if (sub.includes(".") || !isValidClinicSlug(sub)) return { kind: "unknown" };
  return { kind: "clinic", slug: sub };
}

/** The address of a clinic's own site, for links in email: http on localhost, https everywhere else. */
export function clinicOrigin(slug: string, baseDomain: string): string {
  const scheme = /^localhost(:\d+)?$/i.test(baseDomain.trim()) ? "http" : "https";
  return `${scheme}://${slug}.${baseDomain.trim().toLowerCase()}`;
}

export function clinicSlugFromInput(value: string, base: string) {
  const raw = value.trim().toLowerCase();
  if (isValidClinicSlug(raw)) return raw;
  if (!/^(?:https?:\/\/)?[a-z0-9-]+\.[a-z0-9.-]+(?::\d+)?(?:[/?#]|$)/.test(raw)) return null;
  try {
    const url = new URL(raw.includes("://") ? raw : "https://" + raw);
    const slug = url.hostname.split(".")[0];
    return !url.username &&
      !url.password &&
      url.host === slug + "." + base.toLowerCase() &&
      isValidClinicSlug(slug)
      ? slug
      : null;
  } catch {
    return null;
  }
}
