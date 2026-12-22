import { afterEach, describe, expect, it, vi } from "vitest";
import { MersalProvider } from "./mersal";

// No database or secrets needed here: CI's unit run has none of the app's settings.
vi.mock("@/server/env", () => ({ getEnv: () => ({ NODE_ENV: "test" }) }));

const provider = new MersalProvider();
const conn = { apiKey: "test-key-not-real", displayPhone: null };
const input = {
  to: "+962790000000",
  templateName: "tebbdesk_reminder",
  language: "ar",
  variables: ["a", "b"],
};
const reply = (status: number, body: unknown) =>
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status })));

afterEach(() => vi.unstubAllGlobals());

describe("MersalProvider.sendTemplate", () => {
  it("sends the documented request and makes its own message id", async () => {
    reply(200, { isSuccessful: true, errorCodes: [], errors: [] });
    const { providerMessageId } = await provider.sendTemplate(conn, input);
    expect(providerMessageId).toMatch(/^mersal-/);
    const [url, init] = vi.mocked(fetch).mock.calls[0];
    expect(String(url)).toMatch(/\/api\/MersalWhatsappApi\/SendWhatsappMessage$/);
    expect(init?.headers).toMatchObject({ "X-API-KEY": conn.apiKey });
    expect(JSON.parse(init?.body as string)).toEqual({
      phoneNumber: "962790000000",
      templateName: "tebbdesk_reminder",
      languageCode: "ar",
      templateParameters: { "1": "a", "2": "b" },
    });
  });

  it.each([
    [200, { isSuccessful: false }, "rejected", false],
    [500, {}, "rejected", false],
    [401, {}, "bad_key", false],
    [429, {}, "busy", true],
    [503, {}, "busy", true],
  ])("answer %i %j is %s", async (status, body, code, retryable) => {
    reply(status, body);
    await expect(provider.sendTemplate(conn, input)).rejects.toMatchObject({ code, retryable });
  });

  it("never retries when no answer came back, so nothing is sent twice", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("timeout")));
    await expect(provider.sendTemplate(conn, input)).rejects.toMatchObject({
      code: "no_answer",
      retryable: false,
    });
  });
});
