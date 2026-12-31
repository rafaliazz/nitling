/** The colours of code. They are the themes of the diff library, with greys that you can read. */

import { registerCustomTheme, resolveTheme } from "@pierre/diffs";

export const codeThemes = { light: "nitling-light", dark: "nitling-dark" } as const;

/** What the themes use for brackets, commas, text in JSX and parameters. Comments have another grey. */
const tooWeak = /#(636363|a3a3a3)/gi;

registerCustomTheme(codeThemes.light, () => withGrey("pierre-light", codeThemes.light, "#505050"));
registerCustomTheme(codeThemes.dark, () => withGrey("pierre-dark", codeThemes.dark, "#cccccc"));

/** The theme with this grey, which is strong enough on every background: also on a changed word in a chosen line. */
async function withGrey(theme: "pierre-light" | "pierre-dark", name: string, grey: string) {
  const { textmate } = await resolveTheme(theme);
  return { ...JSON.parse(JSON.stringify(textmate).replace(tooWeak, grey)), name };
}
