import { getTranslations } from "next-intl/server";
import { FoldedList } from "@/components/ui/folded-list";
import { RemoveEntryButton } from "@/features/records/remove-controls";
import type { Locale } from "@/i18n/routing";
import { formatDate, formatTime } from "@/lib/format";
import { FormEditor, NewFormPicker } from "./form-editor";
import { FormView } from "./form-view";
import type { EntryRow } from "./service";
import type { FormTemplate } from "./template";
import { getTemplate } from "./templates";

/** The record's Forms tab: start a form from the clinic's pack, fill drafts, read signed forms, correct them. */
export async function FormsTab({
  patientId,
  forms,
  memberId,
  canWrite,
  removable = [],
  sex,
  locale,
}: {
  patientId: string;
  forms: { entries: EntryRow[]; templates: FormTemplate[] };
  memberId: string;
  canWrite: boolean;
  /** Entries this person may remove. */
  removable?: string[];
  /** The patient's, so forms skip questions that don't apply. */
  sex?: string | null;
  locale: Locale;
}) {
  const t = await getTranslations("Forms");
  const title = (x: Pick<FormTemplate, "titleAr" | "titleEn">) => (locale === "en" ? x.titleEn : x.titleAr);
  const draftRank = (e: EntryRow) => Number(!e.signedAt && e.authorId === memberId);
  const entries = forms.entries
    .filter((e) => getTemplate(e.templateKey))
    .sort((a, b) => draftRank(b) - draftRank(a));
  // Chips in the order the clinic's templates are listed, then any older template no longer offered.
  const types = [
    ...new Map(
      [...forms.templates, ...entries.map((e) => getTemplate(e.templateKey)!)].map((x) => [x.key, title(x)]),
    ),
  ].map(([key, label]) => ({ key, label }));
  return (
    <section className="mt-5 flex flex-col gap-4">
      {canWrite && (
        <NewFormPicker
          patientId={patientId}
          templates={forms.templates.map((x) => ({ key: x.key, titleAr: x.titleAr, titleEn: x.titleEn }))}
        />
      )}
      <FoldedList
        types={types}
        empty={<p className="text-muted">{t("empty")}</p>}
        items={entries.map((e, i) => {
          const template = getTemplate(e.templateKey)!;
          const draft = !e.signedAt;
          const mine = e.authorId === memberId;
          return {
            id: e.id,
            type: e.templateKey,
            title: title(template),
            // The newest, and any draft of mine still being written.
            open: i === 0 || (draft && mine),
            meta: `${formatDate(new Date(`${e.visitDate}T12:00:00Z`), locale)} · ${e.authorName}`,
            badges: (
              <>
                {e.amendsEntryId && (
                  <span className="rounded-chip bg-amber-bg px-2 text-[13px] text-amber-text">
                    {t("amendment")}
                  </span>
                )}
                {draft ? (
                  <span className="rounded-chip bg-surface-2 px-2 text-[13px] text-muted">{t("draft")}</span>
                ) : (
                  <span className="num text-[13px] text-muted">
                    {t("signedAt", { time: formatTime(e.signedAt!, locale) })}
                  </span>
                )}
              </>
            ),
            body: (
              <>
                {draft && canWrite && mine ? (
                  <FormEditor entryId={e.id} template={template} initial={e.values} sex={sex} />
                ) : (
                  <>
                    <FormView template={template} values={e.values} locale={locale} />
                    {!draft && canWrite && (
                      <div className="mt-3">
                        <FormEditor entryId={e.id} template={template} initial={e.values} sex={sex} amend />
                      </div>
                    )}
                  </>
                )}
                {removable.includes(e.id) && (
                  <div className="mt-3">
                    <RemoveEntryButton kind="form" id={e.id} />
                  </div>
                )}
              </>
            ),
          };
        })}
      />
    </section>
  );
}
