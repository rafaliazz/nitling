/** Light and dark mode. */

import { useLayoutEffect, useState } from "react";

export type Theme = "light" | "dark";

const storageKey = "nitling theme";

/** The theme and a way to change it. The browser remembers what you chose. */
export function useTheme() {
  const [theme, setTheme] = useState(startingTheme);

  useLayoutEffect(() => {
    document.documentElement.style.colorScheme = theme;
  }, [theme]);

  /** Switches the theme and remembers it. */
  function chooseTheme(chosen: Theme) {
    setTheme(chosen);
    localStorage.setItem(storageKey, chosen);
  }

  return [theme, chooseTheme] as const;
}

/** What you chose before, or else what your system uses. */
function startingTheme(): Theme {
  const saved = localStorage.getItem(storageKey);
  if (saved === "light" || saved === "dark") return saved;
  return matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}
