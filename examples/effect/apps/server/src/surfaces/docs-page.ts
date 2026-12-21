/**
 * The API reference page. The script is pinned to one version and checked against its hash, so a
 * new release, or a changed file on the CDN, cannot run on this page. To upgrade, change both:
 * the hash is the sha384 of dist/browser/standalone.js in that version's npm package.
 */
const SCALAR_SCRIPT = "https://cdn.jsdelivr.net/npm/@scalar/api-reference@1.89.0/dist/browser/standalone.js";
const SCALAR_INTEGRITY = "sha384-xe2T/vWpnA8/GyHv6E94/qAF/Ajwj9UzVI2Q5fRon0voFzu5RRIIc+3+XDsFp5zB";

export const docsHtml = `<!doctype html>
<html>
  <head><meta charset="utf-8" /><title>API docs</title></head>
  <body>
    <div id="app"></div>
    <script src="${SCALAR_SCRIPT}" integrity="${SCALAR_INTEGRITY}" crossorigin="anonymous"></script>
    <script>Scalar.createApiReference("#app", { url: "/openapi.json", hideClientButton: true });</script>
  </body>
</html>`;
