import { ChangePasswordSettings } from "@/features/auth/password-settings";
import { brandStyle } from "@/lib/brand";
import { PageSkeleton } from "@/components/ui/page";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { Suspense, type CSSProperties } from "react";
import { SignOutButton } from "@/features/auth/sign-out-button";
import { TwoFactorSetup } from "@/features/auth/two-factor-setup";
import { AccessMessage, StaffShell } from "@/features/staff/staff-shell";
import { redirect } from "@/i18n/navigation";
import { getAdminContext } from "@/server/admin-session";
import { getStaffContext } from "@/server/session";
import { getHostTarget } from "@/server/tenant";
import { AdminMessage, AdminShell } from "@/features/admin/admin-shell";

export async function generateMetadata() {
  const t = await getTranslations("Security");
  return { title: t("title") };
}

export default function SecurityPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Security />
    </Suspense>
  );
}

async function Security() {
  const locale = await getLocale();
  const t = await getTranslations("Security");
  const tAccount = await getTranslations("AccountSettings");
  const tShell = await getTranslations("Shell");
  if ((await getHostTarget()).kind === "admin") return <AdminSecurity />;
  const ctx = await getStaffContext();

  switch (ctx.kind) {
    case "no_clinic":
      notFound();
    case "signed_out":
      return redirect({ href: "/login", locale });
    case "not_member":
    case "clinic_closed":
      return <AccessMessage reason={ctx.kind} />;
    case "must_change_password":
      return redirect({ href: "/account/password", locale });
    case "needs_two_factor":
      // Required before anything else: a focused screen with no menu.
      return (
        <main
          className="flex min-h-screen items-center justify-center bg-surface-3 px-4 py-10"
          style={brandStyle(ctx.clinic.brandColor)}
        >
          <div className="w-full max-w-md rounded-dialog border border-line bg-surface p-7">
            <p className="text-[13px] text-muted">{t("requiredEyebrow")}</p>
            <h1 className="mt-0.5 text-[19px] font-semibold">{t("requiredTitle")}</h1>
            <p className="mb-6 mt-1 text-muted">{t("requiredBody")}</p>
            <TwoFactorSetup />
            <SignOutButton label={tShell("signOut")} className="mt-4 text-[14px] text-muted hover:text-ink" />
          </div>
        </main>
      );
    case "ok":
      return (
        <StaffShell ctx={ctx} locale={locale}>
          <main className="mx-auto w-full max-w-md px-6 py-10">
            <h1 className="text-[20px] font-semibold">{t("title")}</h1>

            <h2 className="text-[17px] font-semibold">{tAccount("twoStep.title")}</h2>
            {ctx.user.twoFactorEnabled ? (
              <p className="mt-3 rounded-card border border-line px-4 py-3">
                <span className="font-medium text-good-text">{t("enabled")}</span>
                <span className="mt-1 block text-[14px] text-muted">{t("enabledHelp")}</span>
              </p>
            ) : (
              <>
                <p className="mb-6 mt-1 text-muted">{t("optionalBody")}</p>
                <details name="security">
                  <summary className="cursor-pointer">{t("setupOptional")}</summary>
                  <TwoFactorSetup />
                </details>
              </>
            )}
            <details
              name="security"
              aria-labelledby="password-title"
              className="mb-8 mt-5 border-b border-line pb-8"
            >
              <summary id="password-title" className="cursor-pointer text-[17px] font-semibold">
                {tAccount("password.title")}
              </summary>
              <p className="mb-5 mt-1 text-[15px] text-muted">{tAccount("password.body")}</p>
              <ChangePasswordSettings />
            </details>
          </main>
        </StaffShell>
      );
  }
}

/** Two-step login for platform admins: always required, set up here before the console opens. */
async function AdminSecurity() {
  const locale = await getLocale();
  const t = await getTranslations("Security");
  const ta = await getTranslations("Admin");
  const tShell = await getTranslations("Shell");
  const ctx = await getAdminContext();
  switch (ctx.kind) {
    case "not_admin_host":
      notFound();
    case "signed_out":
      return redirect({ href: "/login", locale });
    case "not_admin":
    case "unavailable":
      return <AdminMessage reason={ctx.kind} />;
    case "needs_two_factor":
      return (
        <main
          className="flex min-h-screen items-center justify-center bg-surface-3 px-4 py-10"
          style={{ "--brand": "var(--solid)", "--brand-hover": "var(--solid-hover)" } as CSSProperties}
        >
          <div className="w-full max-w-md rounded-dialog border border-line bg-surface p-7">
            <p className="text-[13px] text-muted">{t("requiredEyebrow")}</p>
            <h1 className="mt-0.5 text-[19px] font-semibold">{ta("requiredTitle")}</h1>
            <p className="mb-6 mt-1 text-muted">{ta("requiredBody")}</p>
            <TwoFactorSetup />
            <SignOutButton label={tShell("signOut")} className="mt-4 text-[14px] text-muted hover:text-ink" />
          </div>
        </main>
      );
    case "ok":
      return (
        <AdminShell ctx={ctx}>
          <main className="mx-auto w-full max-w-md px-6 py-10">
            <h1 className="text-[20px] font-semibold">{t("title")}</h1>
            <p className="mt-3 rounded-card border border-line bg-surface px-4 py-3">
              <span className="font-medium text-good-text">{t("enabled")}</span>
              <span className="mt-1 block text-[14px] text-muted">{t("enabledHelp")}</span>
            </p>
          </main>
        </AdminShell>
      );
  }
}
