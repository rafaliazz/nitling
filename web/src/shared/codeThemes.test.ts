import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveTheme } from "@pierre/diffs";
import { codeThemes } from "./codeThemes.ts";

/** The backgrounds with the least contrast, as measured on the page: a changed word in a line you chose. */
const backgrounds = { light: ["#ddbdcb", "#afd6d8"], dark: ["#6b3547", "#1d5f5b"] };
const comment = "#737373";

test("brackets, commas and plain text can be read on every background", async () => {
  for (const mode of ["light", "dark"] as const) {
    const { textmate } = await resolveTheme(codeThemes[mode]);
    const colours = textmate!.settings.map(({ settings }) => settings.foreground?.toLowerCase());
    const greys = new Set(colours.filter((colour) => /^#(..)\1\1$/.test(colour ?? "") && colour !== comment));
    assert.ok(greys.size > 1);
    for (const grey of greys) {
      for (const background of backgrounds[mode]) {
        const contrast = contrastOf(grey!, background);
        assert.ok(contrast >= 4.5, `${grey} on ${background} has only ${contrast.toFixed(1)}`);
      }
    }
  }
});

/** The contrast of two colours, as WCAG counts it. */
function contrastOf(one: string, other: string): number {
  const [dark, light] = [one, other].map(brightnessOf).sort((a, b) => a - b);
  return (light + 0.05) / (dark + 0.05);
}

/** How bright a colour is, from 0 to 1. */
function brightnessOf(colour: string): number {
  const [red, green, blue] = colour.match(/[^#]{2}/g)!.map((part) => {
    const value = parseInt(part, 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}
