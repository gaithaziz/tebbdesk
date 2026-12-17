import { describe, expect, it } from "vitest";
import { clinicSlugFromInput, isValidClinicSlug, parseHost } from "./host";

describe("parseHost", () => {
  const base = "tebbdesk.com";

  it("resolves clinic subdomains", () => {
    expect(parseHost("smile.tebbdesk.com", base)).toEqual({ kind: "clinic", slug: "smile" });
    expect(parseHost("Smile.Tebbdesk.Com", base)).toEqual({ kind: "clinic", slug: "smile" });
    expect(parseHost("al-shifa.tebbdesk.com:443", base)).toEqual({ kind: "clinic", slug: "al-shifa" });
  });

  it("resolves admin and root", () => {
    expect(parseHost("admin.tebbdesk.com", base)).toEqual({ kind: "admin" });
    expect(parseHost("tebbdesk.com", base)).toEqual({ kind: "root" });
    expect(parseHost("www.tebbdesk.com", base)).toEqual({ kind: "root" });
  });

  it("rejects other hosts, nested and reserved subdomains", () => {
    expect(parseHost("evil.com", base)).toEqual({ kind: "unknown" });
    expect(parseHost("smile.tebbdesk.com.evil.com", base)).toEqual({ kind: "unknown" });
    expect(parseHost("a.b.tebbdesk.com", base)).toEqual({ kind: "unknown" });
    expect(parseHost("api.tebbdesk.com", base)).toEqual({ kind: "unknown" });
    expect(parseHost(null, base)).toEqual({ kind: "unknown" });
  });

  it("works on localhost with a port", () => {
    expect(parseHost("smile.localhost:3000", "localhost:3000")).toEqual({ kind: "clinic", slug: "smile" });
    expect(parseHost("localhost:3000", "localhost:3000")).toEqual({ kind: "root" });
  });
});

describe("isValidClinicSlug", () => {
  it("accepts short lowercase slugs with hyphens", () => {
    expect(isValidClinicSlug("smile")).toBe(true);
    expect(isValidClinicSlug("dr-heba-2")).toBe(true);
  });

  it("rejects bad shapes and reserved words", () => {
    expect(isValidClinicSlug("-smile")).toBe(false);
    expect(isValidClinicSlug("smile_clinic")).toBe(false);
    expect(isValidClinicSlug("admin")).toBe(false);
  });
});

describe("clinicOrigin", () => {
  it("uses http on localhost and https elsewhere", async () => {
    const { clinicOrigin } = await import("./host");
    expect(clinicOrigin("smile", "localhost:3000")).toBe("http://smile.localhost:3000");
    expect(clinicOrigin("smile", "tebbdesk.com")).toBe("https://smile.tebbdesk.com");
    expect(clinicOrigin("al-shifa", "Staging.Tebbdesk.Com")).toBe("https://al-shifa.staging.tebbdesk.com");
  });
});

it("only accepts clinic addresses on the configured domain", () => {
  for (const input of ["smile", "smile.localhost:3000", "https://Smile.localhost:3000/en/login"])
    expect(clinicSlugFromInput(input, "localhost:3000")).toBe("smile");
  for (const input of [
    "admin",
    "smile.localhost:3001",
    "https://x@smile.localhost:3000",
    "smile.localhost:3000.evil",
    "javascript:alert(1)",
  ])
    expect(clinicSlugFromInput(input, "localhost:3000")).toBeNull();
});
