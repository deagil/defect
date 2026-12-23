import { ConfigProvider, Effect, Layer } from "effect";
import { HttpClient, type HttpClientRequest, HttpClientResponse } from "effect/http";
import { describe, expect, it } from "vitest";
import { Outbox } from "../../src/core/outbox.js";
import { render } from "../../src/emails/layout.js";
import { Email, EmailRefused } from "../../src/integrations/email.js";

const letter = { to: "ada@example.com", subject: "Hello", html: "<p>Hi</p>", text: "Hi" };
const resend = { RESEND_API_KEY: "re_1", EMAIL_FROM: "App <app@example.com>" };

/** The real integration, with a stand-in for the network. */
function send(settings: Record<string, string>, reply: () => Response) {
  const requests: { url: string; headers: HttpClientRequest.HttpClientRequest["headers"]; body: unknown }[] = [];
  const client = HttpClient.make((request) =>
    Effect.sync(() => {
      const { body } = request;
      const sent: unknown = body._tag === "Uint8Array" ? JSON.parse(new TextDecoder().decode(body.body)) : null;
      requests.push({ url: request.url, headers: request.headers, body: sent });
      return HttpClientResponse.fromWeb(request, reply());
    }),
  );
  const layer = Email.layer.pipe(
    Layer.provide(Layer.succeed(HttpClient.HttpClient, client)),
    Layer.provide(ConfigProvider.layer(ConfigProvider.fromEnvRecord(settings))),
  );
  return { requests, sent: Email.send({ id: "invoice:1:reminder", ...letter }).pipe(Effect.provide(layer)) };
}

describe("where email goes", () => {
  it("is Resend, under a key made from the email's id", async () => {
    const { requests, sent } = send({ ...resend, DEFECT_ENV: "development", MAILPIT_URL: "http://m" }, () =>
      Response.json({ id: "em_1" }),
    );
    expect(await Effect.runPromise(sent)).toEqual({ id: "em_1" });
    expect(requests).toMatchObject([
      {
        url: "https://api.resend.com/emails",
        headers: { authorization: "Bearer re_1", "idempotency-key": "invoice:1:reminder" },
        body: { ...letter, to: ["ada@example.com"], from: "App <app@example.com>" },
      },
    ]);
  });

  it("is Mailpit in development", async () => {
    const { requests, sent } = send({ DEFECT_ENV: "development", MAILPIT_URL: "http://m/", RESEND_API_KEY: "" }, () =>
      Response.json({ ID: "1" }),
    );
    expect(await Effect.runPromise(sent)).toEqual({ id: "1" });
    expect(requests).toMatchObject([
      { url: "http://m/api/v1/send", body: { From: { Email: "dev@example.com" }, To: [{ Email: "ada@example.com" }] } },
    ]);
  });

  it("is the log in development without Mailpit", async () => {
    const { requests, sent } = send({ DEFECT_ENV: "development" }, () => Response.json({}));
    expect(await Effect.runPromise(sent)).toEqual({ id: "invoice:1:reminder" });
    expect(requests).toEqual([]);
  });

  it.each([
    [{ EMAIL_FROM: "app@example.com" }, /RESEND_API_KEY/],
    [{ EMAIL_FROM: "app@example.com", MAILPIT_URL: "http://m" }, /RESEND_API_KEY/],
    [{ RESEND_API_KEY: "re_1" }, /EMAIL_FROM/],
    [{ RESEND_API_KEY: "re_1", EMAIL_FROM: "App" }, /EMAIL_FROM/],
  ])("stops the server outside development with %j", async (settings, name) => {
    await expect(Effect.runPromise(send(settings, () => Response.json({})).sent)).rejects.toThrow(name);
  });
});

const answers = (status: number) => {
  const reply = () => Response.json({ name: "validation_error", message: "x" }, { status });
  return Effect.runPromise(Effect.flip(send(resend, reply).sent));
};

describe("Resend's answers", () => {
  it("tell a refused email apart from a fault", async () => {
    expect(await answers(422)).toEqual(new EmailRefused({ reason: "validation_error" }));
    // Such as a wrong API key, or too many requests, which can be put right before the retries run out.
    expect(await answers(403)).toMatchObject({ _tag: "PortFailure" });
    expect(await answers(429)).toMatchObject({ _tag: "PortFailure" });
  });
});

const outbox = (secret: string) =>
  Effect.runSync(Effect.provide(Outbox, Outbox.layer(secret, "http://localhost:3000/")));

describe("a sealed email", () => {
  it("shows nothing, and opens with the same secret and id only", () => {
    const { seal, open, site } = outbox("one");
    expect(site).toBe("http://localhost:3000");
    const sealed = seal("a", letter);
    expect(Buffer.from(sealed, "base64url").toString("latin1")).not.toContain("ada@example.com");
    expect(open("a", sealed)).toEqual(letter);
    expect(() => open("b", sealed)).toThrow();
    expect(() => outbox("two").open("a", sealed)).toThrow();
  });
});

describe("the layout", () => {
  it("escapes what it is given, and says the same in plain text", () => {
    const { html, text } = render({
      subject: "S",
      paragraphs: ['<script>"hi"</script>'],
      button: { label: "Go", url: "https://example.com/?a=1&b=2" },
      note: "Bye",
    });
    expect(html).not.toContain("<script>");
    expect(html).toContain("https://example.com/?a=1&amp;b=2");
    expect(text).toBe('<script>"hi"</script>\n\nGo: https://example.com/?a=1&b=2\n\nBye');
  });

  it("shows a code on a line of its own", () => {
    const { html, text } = render({ subject: "S", paragraphs: ["Hi"], code: "012345", note: "Bye" });
    expect(html).toContain("012345");
    expect(html).not.toContain("<a ");
    expect(text).toBe("Hi\n\n012345\n\nBye");
  });
});
