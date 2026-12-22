import { getEnv } from "@/server/env";
import { FakeProvider } from "./fake";
import { MersalProvider } from "./mersal";
import type { ProviderName, WhatsAppProvider } from "./provider";

const fake = new FakeProvider();
const mersal = new MersalProvider();

/** The built-in fake, exposed so tests can script it and read what it was asked to send. */
export const fakeProvider = fake;

/** The fake exists only outside production and only when switched on. */
export function fakeAllowed(): boolean {
  const env = getEnv();
  return env.WHATSAPP_FAKE_PROVIDER === "1" && env.NODE_ENV !== "production";
}

export function getProvider(name: ProviderName): WhatsAppProvider {
  if (name === "fake") {
    if (!fakeAllowed()) throw new Error("the fake WhatsApp provider is not enabled");
    return fake;
  }
  return mersal;
}

export * from "./provider";
