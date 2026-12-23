/** Colour pickers speak hex and the theme file speaks oklch, so these go from one to the other. */

const linear = (channel: number): number => (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);

const round = (value: number, digits: number): number => Number(value.toFixed(digits));

/** How see-through the colour is, as it is written after the slash, such as `10%`. */
const alphaOf = (value: string): string | undefined => /\/\s*([\d.]+%?)\s*\)$/.exec(value)?.[1];

/** `#rrggbb` as oklch. It stays as see-through as the colour it takes the place of. */
export function toOklch(hex: string, before = ""): string {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((at) => linear(Number.parseInt(hex.slice(at, at + 2), 16) / 255));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const lightness = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  const chroma = round(Math.hypot(a, bb), 3);
  const hue = chroma === 0 ? 0 : round(((Math.atan2(bb, a) * 180) / Math.PI + 360) % 360, 1);
  const alpha = alphaOf(before);
  return `oklch(${round(lightness, 3)} ${chroma} ${hue}${alpha === undefined ? "" : ` / ${alpha}`})`;
}

let pen: OffscreenCanvasRenderingContext2D | null | undefined;

/** Any CSS colour as `#rrggbb`, without how see-through it is. */
export function toHex(value: string): string {
  pen ??= new OffscreenCanvas(1, 1).getContext("2d", { willReadFrequently: true });
  if (!pen) return "#000000";
  pen.fillStyle = value.replace(/\s*\/\s*[\d.]+%?\s*\)$/, ")");
  pen.fillRect(0, 0, 1, 1);
  const [r = 0, g = 0, b = 0] = pen.getImageData(0, 0, 1, 1).data;
  return `#${[r, g, b].map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
}
