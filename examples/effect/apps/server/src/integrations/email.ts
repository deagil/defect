import { Config, Effect, Option, Schema } from "effect";
import { SourceError } from "effect/ConfigProvider";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import { APP_NAME } from "../app-info.js";
import { log } from "../core/log.js";
import type { Letter } from "../core/outbox.js";
import { defineIntegration, method } from "../core/ports.js";

/** The provider will not take this email, for example because no such address can exist. */
export class EmailRefused extends Schema.TaggedError<EmailRefused, { readonly brand: unique symbol }>()(
  "EmailRefused",
  { reason: Schema.String },
) {}

const Sent = Schema.Struct({ id: Schema.String });
const MailpitSent = Schema.Struct({ ID: Schema.String });
const Refusal = Schema.Struct({ name: Schema.String });

/** An empty value counts as not set, as in a `.env` file with the line left blank. */
const optional = (name: string) =>
  Config.option(Config.String(name)).pipe(Config.map((found) => found.pipe(Option.filter((value) => value !== ""))));

/** "Name <address>", or an address alone. */
const SENDER = /^(?:(?<name>[^<>]*?)\s*<(?<named>[^\s<>@]+@[^\s<>@]+)>|(?<bare>[^\s<>@]+@[^\s<>@]+))$/;

/** Where email goes. `key` is Resend's. */
type Through =
  | { through: "resend"; url: string; key: string; from: string }
  | { through: "mailpit"; url: string; from: { Name: string; Email: string } }
  | { through: "log" };

const wrong = (message: string) => Config.fail(new SourceError({ message }));

const settings = Config.all({
  environment: optional("DEFECT_ENV"),
  from: optional("EMAIL_FROM"),
  resendKey: optional("RESEND_API_KEY"),
  resendUrl: optional("RESEND_URL"),
  mailpitUrl: optional("MAILPIT_URL"),
}).pipe(
  Config.flatMap((found): Config.Config<Through> => {
    const development = Option.contains(found.environment, "development");
    const from = Option.getOrElse(found.from, () => (development ? `${APP_NAME} <dev@example.com>` : ""));
    if (from === "") return wrong("EMAIL_FROM is required, such as My App <hello@example.com>");
    const sender = SENDER.exec(from)?.groups;
    if (!sender) return wrong("EMAIL_FROM must be an address, or a name and one: My App <hello@example.com>");
    if (Option.isSome(found.resendKey)) {
      const url = Option.getOrElse(found.resendUrl, () => "https://api.resend.com");
      return Config.succeed({ through: "resend", url, key: found.resendKey.value, from });
    }
    // Anyone who can reach Mailpit or the log can read every email, so both are for development only.
    if (!development) return wrong("RESEND_API_KEY is required, unless DEFECT_ENV is development");
    if (Option.isNone(found.mailpitUrl)) return Config.succeed({ through: "log" });
    const { name = "", named, bare = "" } = sender;
    const url = found.mailpitUrl.value.replace(/\/$/, "");
    return Config.succeed({ through: "mailpit", url, from: { Name: name, Email: named ?? bare } });
  }),
);

/** `id` says which email this is, such as `invoice:<id>:reminder`. The same id is never sent twice. */
type Outgoing = Letter & { id: string };

/** Email, through Resend. In development it goes to Mailpit instead, or to the log if there is none. */
export const Email = defineIntegration("email", settings, {
  send: method({
    deadline: "10 seconds",
    key: (email: Outgoing) => email.id,
    run: Effect.fnUntraced(function* ({ to, subject, html, text }, { idempotencyKey, settings: through }) {
      if (through.through === "log") {
        yield* Effect.sync(() => log("info", "email, printed because MAILPIT_URL is not set", { to, subject, text }));
        return { id: idempotencyKey };
      }
      const client = yield* HttpClient.HttpClient;
      if (through.through === "mailpit") {
        const response = yield* HttpClientRequest.post(`${through.url}/api/v1/send`).pipe(
          HttpClientRequest.bodyJson({
            From: through.from,
            To: [{ Email: to }],
            Subject: subject,
            HTML: html,
            Text: text,
          }),
          Effect.flatMap(client.execute),
          Effect.flatMap(HttpClientResponse.filterStatusOk),
        );
        return { id: (yield* HttpClientResponse.schemaBodyJson(MailpitSent)(response)).ID };
      }
      const response = yield* HttpClientRequest.post(`${through.url}/emails`).pipe(
        HttpClientRequest.bearerToken(through.key),
        // Resend remembers a key for a day, and answers a repeat without sending again.
        HttpClientRequest.setHeaders({ "idempotency-key": idempotencyKey, "user-agent": "defect" }),
        HttpClientRequest.bodyJson({ from: through.from, to: [to], subject, html, text }),
        Effect.flatMap(client.execute),
      );
      if (response.status === 400 || response.status === 422) {
        // Its name only, because the message can repeat the address.
        const { name } = yield* HttpClientResponse.schemaBodyJson(Refusal)(response);
        return yield* new EmailRefused({ reason: name });
      }
      const accepted = yield* HttpClientResponse.filterStatusOk(response);
      return yield* HttpClientResponse.schemaBodyJson(Sent)(accepted);
    }),
  }),
});
