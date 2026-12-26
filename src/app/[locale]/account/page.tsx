import { PageSkeleton } from "@/components/ui/page";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { ChangePasswordSettings } from "@/features/auth/password-settings";
import { AdminGate } from "@/features/admin/admin-gate";
import { ChangeEmailForm } from "@/features/admin/controls";
import { Link } from "@/i18n/navigation";

export async function generateMetadata() {
  const t = await getTranslations("AccountSettings");
  return { title: t("title") };
}

/** Settings for the signed-in platform admin (admin.<domain>/account): who you are, your password, two-step login. */
export default function AccountPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Account />
    </Suspense>
  );
}

async function Account() {
  const t = await getTranslations("AccountSettings");
  const tAdmin = await getTranslations("Admin");
  return (
    <AdminGate active="settings">
      {(ctx) => (
        <main className="mx-auto w-full max-w-3xl px-4 py-8 sm:px-8">
          <h1 className="text-[22px] font-semibold">{t("title")}</h1>

          <section className="mt-8 rounded-card border border-line bg-surface p-6">
            <h2 className="text-[17px] font-semibold">{t("account.title")}</h2>
            <dl className="mt-4 grid grid-cols-[8rem_1fr] gap-x-4 gap-y-3 text-[15px]">
              <dt className="text-muted">{t("account.name")}</dt>
              <dd>
                <bdi>{ctx.user.name}</bdi>
              </dd>
              <dt className="text-muted">{t("account.email")}</dt>
              <dd>
                <bdi>{ctx.user.email}</bdi>
              </dd>
              <dt className="text-muted">{t("account.role")}</dt>
              <dd>{tAdmin("role")}</dd>
            </dl>
          </section>

          <section className="mt-6 rounded-card border border-line bg-surface p-6">
            <div className="flex items-center justify-between gap-4">
              <h2 className="text-[17px] font-semibold">{t("twoStep.title")}</h2>
              <span className="text-[14px] font-medium text-good-text">{t("twoStep.enabled")}</span>
            </div>
            <p className="mt-1 max-w-md text-[15px] text-muted">{t("twoStep.help")}</p>
            <Link
              href="/account/security"
              className="mt-4 inline-block text-[14px] font-medium text-brand hover:underline"
            >
              {t("twoStep.manage")}
            </Link>
          </section>
          <details className="mt-6 rounded-card border border-line bg-surface p-6">
            <summary className="cursor-pointer text-[17px] font-semibold">{t("password.title")}</summary>
            <p className="mb-5 mt-1 max-w-md text-[15px] text-muted">{t("password.body")}</p>
            <ChangePasswordSettings />
          </details>
          <details className="mt-6 rounded-card border border-line bg-surface p-6">
            <summary className="cursor-pointer text-[17px] font-semibold">{tAdmin("email.title")}</summary>
            <p className="mb-5 mt-1 max-w-md text-[15px] text-muted">{tAdmin("email.body")}</p>
            <ChangeEmailForm />
          </details>
        </main>
      )}
    </AdminGate>
  );
}
