/**
 * Draws a Markdown file with React elements, and never with HTML from the file. Messages use the same blocks.
 * So a file can't run anything, and it can't load anything from outside. Pictures come from the repo only.
 */

import { createContext, createElement, Fragment, useContext, useLayoutEffect, useMemo, useRef } from "react";
import type { MouseEvent, ReactNode } from "react";
import type { markedLines } from "../diff/lines.ts";
import type { usePlacedQuotes } from "../conversation/placedQuotes.tsx";
import { codeAddress } from "../navigation/place.ts";
import type { Theme } from "../app/theme.ts";
import { Description, Picture } from "../pictures/Picture.tsx";
import { ColouredCode } from "./ColouredCode.tsx";
import { isOnlyPictures, picturesIn } from "./html.ts";
import { readLink } from "./links.ts";
import { partOf, readPage, textOf } from "./parts.ts";
import type { Lines, Node } from "./parts.ts";
import { writeOutHidden } from "./writeOut.ts";

export type PageProps = {
  text: string;
  branch: string;
  commit: string;
  path: string;
  theme: Theme;
  marked: ReturnType<typeof markedLines> | undefined;
  placed: ReturnType<typeof usePlacedQuotes>;
  comment: (lines: Lines) => void;
  whenShown?: (page: HTMLElement) => () => void;
  whenNoPage?: () => void;
};

type Shared = Pick<PageProps, "branch" | "commit" | "path" | "theme" | "comment"> & { marks: Set<Lines> };

const Shared = createContext<Shared>({
  branch: "",
  commit: "",
  path: "",
  theme: "light",
  marks: new Set(),
  comment: () => {},
});
const Comments = createContext(new Map<Lines | undefined, ReactNode[]>());

/** Puts every comment under the part that has its line. */
export function MarkdownPage(props: PageProps) {
  const { text, branch, commit, path, theme, marked, placed, comment, whenShown, whenNoPage } = props;
  const page = useRef<HTMLDivElement>(null);
  const { nodes, parts, problem } = useMemo(() => readPage(text), [text]);
  const marks = useMemo(() => {
    const { changed = [], removedAbove = [] } = marked ?? {};
    const partWith = (line: number) => {
      const part = partOf(parts, line);
      return part && part.first <= line && line <= part.last ? [part] : [];
    };
    const withRemoved = removedAbove.flatMap((line) => partWith(line).filter(({ first }) => first < line));
    return new Set([...changed.flatMap(partWith), ...withRemoved]);
  }, [parts, marked]);
  const blocks = useMemo(() => <Blocks nodes={nodes} />, [nodes]);
  const latestComment = useRef(comment);
  latestComment.current = comment;
  const shared = useMemo(
    () => ({ branch, commit, path, theme, marks, comment: (lines: Lines) => latestComment.current(lines) }),
    [branch, commit, path, theme, marks],
  );

  const comments = new Map<Lines | undefined, ReactNode[]>();
  for (const { id } of placed.quotes) {
    const line = placed.places.get(id)?.below?.new;
    const part = line ? partOf(parts, line) : undefined;
    comments.set(part, [...(comments.get(part) ?? []), placed.show(id)]);
  }

  useLayoutEffect(() => {
    if (problem) whenNoPage?.();
  }, [problem]);
  useLayoutEffect(() => whenShown?.(page.current!), []);

  return (
    <div ref={page} className="markdown-page">
      {comments.has(undefined) && <div className="folded-comments">{comments.get(undefined)}</div>}
      {problem && <p className="file-note">{problem} Choose Source to read it.</p>}
      <Shared value={shared}>
        <Comments value={comments}>{blocks}</Comments>
      </Shared>
    </div>
  );
}

type BlocksProps = { nodes: Node[]; depth?: number; inPart?: boolean };

/** Draws blocks below each other. */
export function Blocks({ nodes, ...place }: BlocksProps) {
  return nodes.map((node, index) => <Block key={index} node={node} {...place} />);
}

/** A list, a table or a plain block. A part you can comment on has no other part inside it. */
function Block({ node, depth = 0, inPart = false }: { node: Node; depth?: number; inPart?: boolean }) {
  const { type, tag, children, lines, attributes, isDone } = node;
  if (type === "bullet_list" || type === "ordered_list") {
    const start = attributes.start ? Number(attributes.start) : undefined;
    return createElement(tag, { start }, <Blocks nodes={children} depth={depth + 1} inPart={inPart} />);
  }
  if (type === "list_item") {
    return (
      <li className={isDone === undefined ? undefined : "task"}>
        {isDone !== undefined && (
          <input type="checkbox" checked={isDone} disabled aria-label={isDone ? "Done" : "Not done"} />
        )}
        <Blocks nodes={children} depth={depth} inPart={inPart} />
      </li>
    );
  }
  if (type === "table") {
    return (
      <div className="page-table" style={indent(depth)}>
        <table>
          {children.map(({ tag, children }) =>
            createElement(tag, { key: tag }, children.map((row, index) => <Row key={index} row={row} inPart={inPart} />)),
          )}
        </table>
      </div>
    );
  }
  const shown = <PlainBlock node={node} />;
  return inPart ? shown : <Part lines={lines!} depth={depth}>{shown}</Part>;
}

/** Code, a quote, a heading or a paragraph. */
function PlainBlock({ node }: { node: Node }) {
  const { type, tag, text, info, name, children } = node;
  if (type === "fence" || type === "code_block") return <ColouredCode text={writeOutHidden(text)} info={info} />;
  if (type === "html_block") return <Html text={text.trimEnd()} tag="pre" />;
  if (type === "left_out") return <pre className="page-source">{writeOutHidden(text.trimEnd())}</pre>;
  if (type === "blockquote") return <blockquote><Blocks nodes={children} inPart /></blockquote>;
  if (type === "hr") return <hr />;
  const words = <Words nodes={children} />;
  if (type === "heading") return createElement(tag, { "data-heading": name, tabIndex: name && -1 }, words);
  return tag ? createElement(tag, null, words) : words;
}

/** A part with its own lines, a button to comment, and the comments on it. */
function Part({ lines, depth, children }: { lines: Lines; depth: number; children: ReactNode }) {
  const { marks } = useContext(Shared);
  return (
    <div className="page-part" style={indent(depth)} {...aboutPart(lines, marks)}>
      <AddComment lines={lines} />
      {children}
      <CommentsOn lines={lines} />
    </div>
  );
}

/** A row of a table is a part too. Its comments get a row of their own below it. */
function Row({ row: { children, lines }, inPart }: { row: Node; inPart: boolean }) {
  const { marks } = useContext(Shared);
  const cells = children.map(({ tag, attributes, children }, index) => (
    createElement(
      tag,
      { key: index, className: attributes.style?.replace("text-align:", "to-") },
      index === 0 && !inPart && <AddComment lines={lines!} />,
      <Words nodes={children} />,
    )
  ));
  if (inPart) return <tr>{cells}</tr>;
  return (
    <>
      <tr className="page-part" {...aboutPart(lines!, marks)}>{cells}</tr>
      <CommentsOn lines={lines!} columns={children.length} />
    </>
  );
}

/** The comments on this part. */
function CommentsOn({ lines, columns }: { lines: Lines; columns?: number }) {
  const found = useContext(Comments).get(lines);
  if (!found || !columns) return found;
  return <tr><td className="row-comments" colSpan={columns}>{found}</td></tr>;
}

/** The lines and the mark, where `jump.ts` and `readingPlace.ts` look for them. */
function aboutPart(lines: Lines, marks: Set<Lines>) {
  return { "data-first": lines.first, "data-last": lines.last, "data-changed": marks.has(lines) || undefined };
}

/** The button to comment. A screen reader also hears that the part changed. */
function AddComment({ lines }: { lines: Lines }) {
  const { marks, comment } = useContext(Shared);
  const { first, last } = lines;
  const place = first === last ? `line ${first}` : `lines ${first}–${last}`;
  return (
    <>
      <button className="add-comment" aria-label={`Comment on ${place}`} title={`Comment on ${place}`} onClick={() => comment(lines)} />
      {marks.has(lines) && <span className="visually-hidden">Changed: </span>}
    </>
  );
}

/** Draws the words in a block. */
function Words({ nodes }: { nodes: Node[] }) {
  return nodes.map((node, index) => <Fragment key={index}><Word node={node} /></Fragment>);
}

/** Some text, or something in it like a link. */
function Word({ node }: { node: Node }) {
  const { type, tag, attributes, children } = node;
  const text = writeOutHidden(node.text);
  if (type === "text") return text;
  if (type === "softbreak") return "\n";
  if (type === "hardbreak" || (type === "html_inline" && /^<br\s*\/?>$/i.test(text))) return <br />;
  if (type === "code_inline") return <code>{text}</code>;
  if (type === "html_inline") return <Html text={node.text} tag="span" />;
  if (type === "image") return <PageImage address={attributes.src} alt={textOf(node)} />;
  const words = <Words nodes={children} />;
  if (type === "link") return <Link address={attributes.href}>{words}</Link>;
  return tag ? createElement(tag, null, words) : words;
}

/**
 * HTML is shown as it is written, with the pictures of the repo below it.
 * When it says nothing more than the pictures do, there are only the pictures.
 */
function Html({ text, tag }: { text: string; tag: "pre" | "span" }) {
  const { path, theme } = useContext(Shared);
  const pictures = useMemo(() => picturesIn(text, theme), [text, theme]);
  const isAll = useMemo(() => pictures.length > 0 && isOnlyPictures(text), [text, pictures]);
  const shown = isAll ? pictures : pictures.filter(({ address }) => readLink(address, path)?.to === "file");
  const images = shown.map((picture, index) => <Fragment key={index}><PageImage {...picture} /> </Fragment>);
  const isCentered = isAll && /align=.?center/i.test(text);
  return (
    <>
      {!isAll && createElement(tag, { className: "page-source" }, writeOutHidden(text))}
      {images.length > 0 && tag === "pre" ? <p className={isCentered ? "to-center" : undefined}>{images}</p> : images}
    </>
  );
}

/** A picture of the repo. One from outside is never loaded, so it is only described. */
function PageImage({ address, ...about }: { address: string; alt: string; width?: string; height?: string }) {
  const { branch, commit, path } = useContext(Shared);
  const link = readLink(address, path);
  if (link?.to !== "file") return <Description alt={about.alt} address={address} />;
  return <Picture place={{ branch, commit, path: link.path }} {...about} />;
}

/** Opens a file in Code, a heading on this page, or a website. Any other link is only text. */
function Link({ address, children }: { address: string; children: ReactNode }) {
  const { branch, path } = useContext(Shared);
  const link = readLink(address, path);
  if (link?.to === "web") {
    return <a href={link.address} title={link.address} target="_blank" rel="noopener noreferrer">{children}</a>;
  }
  if (link?.to === "file") {
    return <a href={codeAddress(branch, link.path, link.line)} title={link.path}>{children}</a>;
  }
  if (link?.to === "heading") {
    return <button className="link" title={address} onClick={(event) => goToHeading(event, link.name)}>{children}</button>;
  }
  return children;
}

/** Scrolls to a heading in the same file. */
function goToHeading({ currentTarget }: MouseEvent, name: string) {
  const page = currentTarget.closest(".markdown-page");
  const heading = page?.querySelector<HTMLElement>(`[data-heading="${CSS.escape(name)}"]`);
  heading?.scrollIntoView();
  heading?.focus({ preventScroll: true });
}

/** How far a part in a list goes to the right. */
function indent(depth: number) {
  return depth > 0 ? { "--depth": depth } as object : undefined;
}
