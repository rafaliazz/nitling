/** A block of code in a Markdown page. */

import { getSharedHighlighter } from "@pierre/diffs";
import type { SupportedLanguages, ThemedToken } from "@pierre/diffs";
import { Fragment, useEffect, useRef, useState } from "react";

const mostColoured = 50_000;

/** Gets its colors when you scroll near it. Very long code stays plain, because colors take time. */
export function ColouredCode({ text, info }: { text: string; info: string }) {
  const code = text.replace(/\n$/, "");
  const language = /^[^\s,{]*/.exec(info)![0].toLowerCase();
  const block = useRef<HTMLPreElement>(null);
  const [lines, setLines] = useState<ThemedToken[][]>();

  useEffect(() => {
    if (!language || code.length > mostColoured) return;
    let outdated = false;
    const whenNear = new IntersectionObserver(([{ isIntersecting }]) => {
      if (!isIntersecting) return;
      whenNear.disconnect();
      colour(code, language).then((lines) => !outdated && setLines(lines), () => {});
    });
    whenNear.observe(block.current!);
    return () => {
      outdated = true;
      whenNear.disconnect();
    };
  }, [code, language]);

  return (
    <pre ref={block} className="page-code">
      <code>
        {lines?.map((line, index) => (
          <Fragment key={index}>
            {index > 0 && "\n"}
            {line.map(({ content, htmlStyle }, place) => <span key={place} style={htmlStyle}>{content}</span>)}
          </Fragment>
        )) ?? code}
      </code>
    </pre>
  );
}

/** Colors the code with the same themes as the diff. */
async function colour(code: string, language: string): Promise<ThemedToken[][]> {
  const themes = { light: "pierre-light", dark: "pierre-dark" } as const;
  const highlighter = await getSharedHighlighter({
    themes: Object.values(themes),
    langs: [language as SupportedLanguages],
  });
  const options = { lang: language, themes, defaultColor: "light-dark()", tokenizeMaxLineLength: 1000 };
  return highlighter.codeToTokens(code, options).tokens;
}
