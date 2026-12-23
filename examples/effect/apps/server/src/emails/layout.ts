import { APP_NAME } from "../app-info.js";

// How every email looks. Change it here.
const COLOURS = { background: "#f4f4f5", card: "#ffffff", text: "#18181b", quiet: "#71717a", button: "#18181b" };
const FONT = "system-ui, -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";

/** What an email says, as plain text. The layout turns it into HTML and escapes it. */
export type Content = {
  subject: string;
  paragraphs: string[];
  button?: { label: string; url: string };
  /** Something to type in, shown large. */
  code?: string;
  /** In small print at the end. */
  note: string;
};

const escape = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

const buttonHtml = ({ label, url }: { label: string; url: string }) => `
<p style="margin:24px 0"><a href="${escape(url)}" style="display:inline-block;padding:12px 20px;border-radius:8px;background:${COLOURS.button};color:${COLOURS.card};text-decoration:none">${escape(label)}</a></p>
<p style="margin:0 0 16px;font-size:14px;color:${COLOURS.quiet}">Or open this link:<br><a href="${escape(url)}" style="color:${COLOURS.quiet};word-break:break-all">${escape(url)}</a></p>`;

const codeHtml = (code: string) => `
<p style="margin:24px 0;font-size:32px;font-weight:600;letter-spacing:6px">${escape(code)}</p>`;

/** Email programs ignore most style sheets, so the styles are on the elements, and a table centres them. */
export function render({ subject, paragraphs, button, code, note }: Content): {
  subject: string;
  html: string;
  text: string;
} {
  const html = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escape(subject)}</title></head>
<body style="margin:0;background:${COLOURS.background};color:${COLOURS.text};font:16px/1.5 ${FONT}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:${COLOURS.card};border-radius:12px"><tr><td style="padding:32px">
<p style="margin:0 0 24px;font-weight:600">${escape(APP_NAME)}</p>
${paragraphs.map((each) => `<p style="margin:0 0 16px">${escape(each)}</p>`).join("\n")}${code ? codeHtml(code) : ""}${button ? buttonHtml(button) : ""}
<p style="margin:0;font-size:14px;color:${COLOURS.quiet}">${escape(note)}</p>
</td></tr></table>
</td></tr></table>
</body>
</html>`;
  const middle = [...(code ? [code] : []), ...(button ? [`${button.label}: ${button.url}`] : [])];
  return { subject, html, text: [...paragraphs, ...middle, note].join("\n\n") };
}
