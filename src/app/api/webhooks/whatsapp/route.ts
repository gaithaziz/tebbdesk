import { NextResponse } from "next/server";
import { handleProviderEvents } from "@/features/messaging/webhook";
import { allow, clientIp, rateKey } from "@/features/booking/rate-limit";
import { captureError } from "@/server/monitoring";
import { db } from "@/server/db";
import { getProvider, type ProviderName } from "@/server/whatsapp";

/** The biggest body we read. A real provider call is a few kilobytes. */
const MAX_BODY = 256_000;

/**
 * The provider's call back (docs/WHATSAPP-AUTOMATION-PLAN.md §7.3): `/api/webhooks/whatsapp?provider=mersal`. The
 * signature over the raw body is checked first; nothing is read from a call that fails it. Answers 200 fast.
 */
export async function POST(request: Request) {
  const name = new URL(request.url).searchParams.get("provider") ?? "mersal";
  if (name !== "mersal" && name !== "fake") return new NextResponse(null, { status: 404 });
  let provider;
  try {
    provider = getProvider(name as ProviderName);
  } catch {
    return new NextResponse(null, { status: 404 });
  }
  // Scope starts with "book:" so the limiter's own sweep of old windows also cleans these.
  if (!(await allow(db(), rateKey("book:webhook", clientIp(request.headers)), 600, 60)))
    return new NextResponse(null, { status: 429 });

  const raw = await request.text();
  if (raw.length > MAX_BODY) return new NextResponse(null, { status: 413 });
  if (!provider.verifyWebhook(request.headers, raw)) return new NextResponse(null, { status: 401 });

  try {
    await handleProviderEvents(db(), provider.name, provider.parseWebhook(raw));
  } catch (error) {
    captureError(error, "whatsapp.webhook");
    return new NextResponse(null, { status: 500 }); // the provider retries
  }
  return new NextResponse(null, { status: 200 });
}
