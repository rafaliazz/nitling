/** A picture of the repo, for a Markdown page, for Code and for Changes. */

import { useEffect, useRef, useState } from "react";
import type { ReactNode, RefObject } from "react";
import { writeOutHidden } from "../markdown/writeOut.ts";
import { keptPicture, keyOf, knownSize, loadPicture } from "./load.ts";
import type { Loaded, Place } from "./load.ts";

const mostOnPage = 128 * 1024 * 1024;
let onPage = 0;

type Props = { place: Place; alt: string; width?: string; height?: string; whenLoaded?: (picture: Loaded) => void };

/** Another picture starts from nothing, so an old one never stands in its place. */
export function Picture(props: Props) {
  return <OnePicture key={keyOf(props.place)} {...props} />;
}

/**
 * It is there while you are near it. Further away an empty picture of the same size holds its place,
 * so a page with hundreds of pictures stays light and nothing moves.
 */
function OnePicture({ place, alt, width, height, whenLoaded }: Props) {
  const image = useRef<HTMLImageElement>(null);
  const isNear = useIsNear(image);
  const key = keyOf(place);
  const [picture, setPicture] = useState(() => keptPicture(key));
  const [problem, setProblem] = useState<string>();

  useEffect(() => {
    if (isNear === false) setPicture(undefined);
    if (!isNear) return;
    let isWanted = true;
    let taken = 0;
    /** Shows it, unless you went away. Hundreds of large ones close together would stop the page. */
    const show = (loaded: Loaded | undefined) => {
      if (!isWanted || !loaded) return;
      if (onPage + loaded.src.length > mostOnPage) return setProblem("There are too many large pictures here.");
      taken = loaded.src.length;
      onPage += taken;
      setPicture(loaded);
      whenLoaded?.(loaded);
    };
    const known = keptPicture(key);
    if (known) show(known);
    else loadPicture(place, () => isWanted).then(show, ({ message }: Error) => isWanted && setProblem(message));
    return () => {
      isWanted = false;
      onPage -= taken;
    };
  }, [isNear]);

  if (problem) return <Description alt={alt} address={place.path}>{problem}</Description>;
  const { width: wide, height: high } = knownSize(key) ?? { width: parseInt(width ?? "1"), height: parseInt(height ?? "1") };
  return (
    <img
      ref={image}
      className="picture"
      src={picture?.src ?? emptyPicture(wide, high)}
      alt={alt}
      width={width}
      height={height}
      decoding="async"
    />
  );
}

/** What is in a picture that isn't shown, where it is, and why. */
export function Description({ alt, address, children }: { alt: string; address: string; children?: ReactNode }) {
  return (
    <span className="page-image">
      Image: {writeOutHidden(alt)} <span className="muted">{writeOutHidden(address)}</span>{children && <> · {children}</>}
    </span>
  );
}

/** A picture with its name and size above it. */
export function PictureWithSize({ place, name }: { place: Place; name: string }) {
  const [size, setSize] = useState("");
  return (
    <figure>
      <figcaption className="muted">{name}{size}</figcaption>
      <Picture place={place} alt={name} whenLoaded={(picture) => setSize(` · ${describeSize(picture)}`)} />
    </figure>
  );
}

/** The size in pixels and bytes. */
function describeSize({ width, height, bytes }: Loaded): string {
  const kilobytes = bytes / 1024;
  const size =
    bytes < 1024 ? `${bytes} bytes` : kilobytes < 1024 ? `${kilobytes.toFixed(1)} KB` : `${(kilobytes / 1024).toFixed(1)} MB`;
  return `${width} × ${height} pixels · ${size}`;
}

/** An empty picture that takes the same room. */
function emptyPicture(width: number, height: number): string {
  return `data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='${width}' height='${height}'/%3E`;
}

/** Says if you are near it. Nothing until the browser knows. */
function useIsNear(image: RefObject<HTMLImageElement | null>): boolean | undefined {
  const [isNear, setIsNear] = useState<boolean>();
  useEffect(() => {
    const near = { rootMargin: "1000px 0px", scrollMargin: "1000px 0px" };
    const watcher = new IntersectionObserver((entries) => setIsNear(entries.at(-1)!.isIntersecting), near);
    watcher.observe(image.current!);
    return () => watcher.disconnect();
  }, []);
  return isNear;
}
