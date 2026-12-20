import { formatPhone } from "@/lib/format";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { BookingFlow } from "@/features/booking/booking-flow";
import { PublicShell } from "@/features/booking/public-shell";
import { loadPublicClinic, publicOptions } from "@/features/booking/service";
import { turnstileMode } from "@/features/booking/turnstile";
import { withTenant } from "@/server/db";
import { getEnv } from "@/server/env";
import { getHostTarget } from "@/server/tenant";
import { Link } from "@/i18n/navigation";

export async function generateMetadata() {
  const t = await getTranslations("Book");
  return { title: t("title") };
}

export default function BookPage({ searchParams }: { searchParams: Promise<{ branch?: string }> }) {
  return (
    <Suspense fallback={<div className="min-h-screen bg-surface-3" />}>
      <Booking searchParams={searchParams} />
    </Suspense>
  );
}

async function Booking({ searchParams }: { searchParams: Promise<{ branch?: string }> }) {
  const target = await getHostTarget();
  if (target.kind !== "clinic") notFound();
  const wanted = (await searchParams).branch ?? null;
  const clinic = await loadPublicClinic(target.slug, undefined, wanted);
  const t = await getTranslations("Book");
  if (!clinic) {
    // No public clinic. Do not expose private contact details or membership status.
    return (
      <main className="mx-auto flex min-h-screen w-full max-w-xl flex-col justify-center px-4 py-10 text-center">
        <h1 className="text-[20px] font-semibold">{t("unavailable.title")}</h1>
        <p className="mt-2 text-muted">{t("unavailable.body")}</p>
      </main>
    );
  }
  if (turnstileMode() === "closed") {
    return (
      <PublicShell clinic={clinic}>
        <h2 className="font-semibold">{t("unavailable.title")}</h2>
        <p className="my-2 text-muted">{t("unavailable.body")}</p>
        {clinic.phone && (
          <a dir="ltr" className="inline-block py-3 underline" href={`tel:${clinic.phone}`}>
            {formatPhone(clinic.phone)}
          </a>
        )}
      </PublicShell>
    );
  }
  // More than one branch (phase 6): the patient picks the branch first.
  if (clinic.branches.length > 1 && !clinic.branches.some((b) => b.id === wanted)) {
    return (
      <PublicShell clinic={clinic}>
        <h2 className="mb-4 text-[17px] font-semibold">{t("chooseBranch")}</h2>
        <ul className="flex flex-col gap-3">
          {clinic.branches.map((b) => (
            <li key={b.id}>
              <Link
                href={{ pathname: "/book", query: { branch: b.id } }}
                className="block rounded-card border border-line bg-surface px-4 py-3 hover:border-line-strong"
              >
                <span className="block text-[16px] font-medium">{b.name}</span>
                {b.address && <span className="block text-[14px] text-muted">{b.address}</span>}
              </Link>
            </li>
          ))}
        </ul>
      </PublicShell>
    );
  }
  const options = await withTenant(clinic.id, (tx) => publicOptions(tx, clinic));
  return (
    <PublicShell clinic={clinic}>
      {clinic.phone && (
        <a dir="ltr" className="mb-4 block underline" href={`tel:${clinic.phone}`}>
          {formatPhone(clinic.phone)}
        </a>
      )}
      {options.services.length + options.bundles.length > 0 && (
        <p className="mb-5 text-[15px] text-muted">{t("intro")}</p>
      )}
      {options.services.length + options.bundles.length === 0 ? (
        <p className="text-muted">{t("noServices")}</p>
      ) : (
        <BookingFlow
          branchName={clinic.branches.find((b) => b.id === clinic.branchId)?.name}
          approval={clinic.settings.requireApproval}
          services={[
            ...options.services,
            ...options.bundles.map(({ serviceId, sessions, ...b }) => ({
              ...b,
              bundle: { serviceId, sessions },
            })),
          ]}
          doctors={options.practitioners}
          turnstileSiteKey={turnstileMode() === "required" ? (getEnv().TURNSTILE_SITE_KEY ?? null) : null}
          branchId={clinic.branches.length > 1 ? clinic.branchId : null}
        />
      )}
    </PublicShell>
  );
}
