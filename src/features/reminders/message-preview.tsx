import { renderMessage } from "./custom-text";

/** A message the way the patient reads it: always Arabic, with sample details filled in. */
export function MessagePreview({ text, sample }: { text: string; sample: Record<string, string> }) {
  return (
    <div className="rounded-card border border-wa-line bg-wa-bg p-4">
      <p dir="rtl" lang="ar" className="text-[15px] leading-[1.8] whitespace-pre-wrap text-ink">
        {renderMessage(text, sample)}
      </p>
    </div>
  );
}
