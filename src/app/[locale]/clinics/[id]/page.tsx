import { notFound } from "next/navigation";
import { getLocale } from "next-intl/server";
import { Suspense } from "react";
import { z } from "zod";
import { PageSkeleton } from "@/components/ui/page";
import { AdminGate } from "@/features/admin/admin-gate";
import { ClinicDetail } from "@/features/admin/clinic-detail";
import { EMPTY_USAGE, usageByClinic } from "@/features/admin/reports";
import { getClinic, getWhatsAppState } from "@/features/admin/service";
import { fakeAllowed } from "@/server/whatsapp";
import type { Locale } from "@/i18n/routing";
import { platformDb } from "@/server/db/platform";

export default function ClinicPage({ params }: PageProps<"/[locale]/clinics/[id]">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Detail params={params} />
    </Suspense>
  );
}

async function Detail({ params }: Pick<PageProps<"/[locale]/clinics/[id]">, "params">) {
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) notFound();
  const locale = (await getLocale()) as Locale;
  return (
    <AdminGate>
      {async () => {
        const now = new Date();
        const [data, usage, whatsapp] = await Promise.all([
          getClinic(platformDb(), id.data),
          usageByClinic(platformDb(), new Date(now.getTime() - 30 * 86_400_000), id.data),
          getWhatsAppState(platformDb(), id.data, now),
        ]);
        if (!data) notFound();
        return (
          <ClinicDetail
            data={data}
            usage30={usage.get(id.data) ?? EMPTY_USAGE}
            whatsapp={whatsapp}
            fakeProviderAllowed={fakeAllowed()}
            locale={locale}
            now={now}
          />
        );
      }}
    </AdminGate>
  );
}
