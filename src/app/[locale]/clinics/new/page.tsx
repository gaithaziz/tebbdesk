import { getLocale, getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { Card } from "@/components/ui/card";
import { Page, PageHeader, PageSkeleton } from "@/components/ui/page";
import { AdminGate } from "@/features/admin/admin-gate";
import { getEnv } from "@/server/env";
import { NewClinicForm } from "@/features/admin/controls";

export async function generateMetadata() {
  const t = await getTranslations("Admin.create");
  return { title: t("title") };
}

export default function NewClinicPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <New />
    </Suspense>
  );
}

async function New() {
  await getLocale();
  const t = await getTranslations("Admin.create");
  return (
    <AdminGate>
      {() => (
        <Page narrow="lg">
          <PageHeader title={t("title")} />
          <Card bodyClassName="p-5 sm:p-6">
            <NewClinicForm baseDomain={getEnv().APP_BASE_DOMAIN} />
          </Card>
        </Page>
      )}
    </AdminGate>
  );
}
