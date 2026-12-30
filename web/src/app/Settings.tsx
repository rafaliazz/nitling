/** The button "Settings" at the bottom left, and the menu it opens. */

import { useId, useRef } from "react";
import { chooseSideBySide, inlineOrSideBySide, sideBySide } from "../diff/SideBySide.tsx";
import { chooseWhitespaceHidden, whitespaceHidden } from "../diff/WhitespaceHidden.tsx";
import { Switch } from "../shared/Switch.tsx";
import type { Theme } from "./theme.ts";

type Props = { theme: Theme; chooseTheme: (theme: Theme) => void };

const themes: [Theme, string][] = [["light", "Light"], ["dark", "Dark"]];

/** The browser closes the menu with Escape or a click beside it, and puts the focus back on the button. */
export function Settings({ theme, chooseTheme }: Props) {
  const id = useId();
  const menu = useRef<HTMLDivElement>(null);
  return (
    <>
      <button className="quiet" popoverTarget={id}>Settings</button>
      <div
        ref={menu}
        id={id}
        className="popover-box settings-menu"
        popover="auto"
        role="dialog"
        aria-label="Settings"
        onToggle={({ newState }) => newState === "open" && menu.current!.querySelector("button")!.focus()}
      >
        <div>
          <span>Theme</span>
          <Switch label="Theme" options={themes} chosen={theme} choose={chooseTheme} />
        </div>
        <div>
          <span>Changes</span>
          <Switch label="Changes" options={inlineOrSideBySide} chosen={sideBySide.use()} choose={chooseSideBySide} />
        </div>
        <label>
          <input
            type="checkbox"
            checked={whitespaceHidden.use()}
            onChange={(event) => chooseWhitespaceHidden(event.target.checked)}
          />
          Hide whitespace changes
        </label>
      </div>
    </>
  );
}
