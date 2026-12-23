import { useEffect } from "react";
import { stored } from "./stored";

export const themes = ["system", "light", "dark"] as const;
export type Theme = (typeof themes)[number];

const KEY = "theme";
const DARK = "(prefers-color-scheme: dark)";
const isTheme = (value: string): value is Theme => themes.some((theme) => theme === value);

export const theme = stored<Theme>(KEY, "system", isTheme);

/** Runs in the page's head, so that a dark page is dark from the first paint. */
export const themeScript = `{const t=localStorage.getItem("${KEY}");document.documentElement.classList.toggle("dark",t==="dark"||(t!=="light"&&matchMedia("${DARK}").matches))}`;

/** Keeps the page in the chosen theme, and in the system's when that is the choice. */
export function useTheme(): void {
  const chosen = theme.use();
  useEffect(() => {
    const system = window.matchMedia(DARK);
    const apply = () => {
      const dark = chosen === "dark" || (chosen === "system" && system.matches);
      document.documentElement.classList.toggle("dark", dark);
    };
    apply();
    system.addEventListener("change", apply);
    return () => system.removeEventListener("change", apply);
  }, [chosen]);
}
