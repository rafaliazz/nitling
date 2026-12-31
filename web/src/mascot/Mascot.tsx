/** The drawing of the logo: the old code in red behind the new code in green. */

import { useId } from "react";
import type { ReactNode } from "react";
import type { Mood } from "./mood.ts";

const red = "M16.5 4C25.5 4 30.5 11.5 30.5 20.5C30.5 27.5 27.5 30.5 21.5 30.5H11C5.5 30.5 2.5 27.5 2.5 20.5C2.5 11.5 7.5 4 16.5 4Z";
const green =
  "M31.5 17.5C40.5 17.5 45.5 24.5 45.5 33.5C45.5 40.5 42.5 44 36.5 44H26C20.5 44 17.5 40.5 17.5 33.5C17.5 24.5 22.5 17.5 31.5 17.5Z";

const pluses = <path className="face" d="M23.1 30.5h5.8M26 27.6v5.8M34.1 30.5h5.8M37 27.6v5.8" />;
const eyes: Record<Mood, ReactNode> = {
  asleep: <path className="face" d="M23.2 31h5.6M34.2 31h5.6" />,
  awake: pluses,
  waiting: pluses,
  reading: (
    <>
      <path className="face" strokeWidth="1.8" d="M30.4 29.6q1.1-.8 2.2 0" />
      <circle className="lens" cx="26" cy="30.4" r="4.4" />
      <circle className="lens" cx="37" cy="30.4" r="4.4" />
      <g className="pupils">
        <circle className="dot" cx="27.2" cy="31.5" r="1.9" />
        <circle className="dot" cx="38.2" cy="31.5" r="1.9" />
      </g>
    </>
  ),
  happy: <path className="face" d="M23 32l3-3.4 3 3.4M34 32l3-3.4 3 3.4" />,
  worried: (
    <>
      <circle className="dot" cx="26.2" cy="32" r="1.9" />
      <circle className="dot" cx="36.8" cy="32" r="1.9" />
      <path className="face" strokeWidth="2" d="M23.2 28.4l3.8-1.8M39.8 28.4l-3.8-1.8" />
    </>
  ),
};

const mouths: Record<Mood, ReactNode> = {
  asleep: <path className="face" strokeWidth="2" d="M30 37.5h3" />,
  awake: <path className="face" strokeWidth="2.2" d="M28.5 36.4q3 3 6 0" />,
  waiting: <path className="face dot" strokeWidth="1.6" d="M28.5 35.4h6q-.5 3.7-3 3.7t-3-3.7Z" />,
  reading: <path className="face" strokeWidth="2" d="M30 38.4h3" />,
  happy: <path className="face" strokeWidth="2.2" d="M27.5 35.8q4 4.8 8 0" />,
  worried: <path className="face" strokeWidth="2" d="M28.5 38q1.5-2 3-.5t3-.5" />,
};

/** The red one sleeps without a mouth, and only stops smiling when something is wrong. */
const redMouths: Partial<Record<Mood, string>> = { asleep: "", worried: "M11.7 21.4h3" };

type Props = { mood: Mood; moves?: boolean };

/**
 * Every mood has its own eyes and mouth on the green one. The red one stays calm.
 * The mask cuts a gap in the red one around the green one, so that you see what is behind them.
 */
export function Mascot({ mood, moves = false }: Props) {
  const gap = useId();
  return (
    <svg className={`mascot ${mood}${moves ? " moves" : ""}`} viewBox="0 0 48 48" aria-hidden="true">
      <mask id={gap}>
        <rect width="48" height="48" fill="#fff" />
        <path stroke="#000" strokeWidth="6" d={green} />
      </mask>
      <g mask={`url(#${gap})`}>
        <path className="red" d={red} />
        <path className="face" d="M7.3 15.6h5M16.1 15.6h5" />
        <path className="face" strokeWidth="1.9" d={redMouths[mood] ?? "M11.2 20.8q2 1.7 4 0"} />
      </g>
      <path className="green" d={green} />
      <g className="eyes">{eyes[mood]}</g>
      {mouths[mood]}
    </svg>
  );
}
