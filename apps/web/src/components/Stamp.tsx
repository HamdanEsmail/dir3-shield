import { useId } from "react";
import { type StampState, look } from "@/design/look";
import { stringsFor } from "@/strings";
import { stampTime } from "@/view/time";
import styles from "./Stamp.module.css";

/**
 * The Arabic words differ in height: معلق reaches up, مسموح lies flat. Each has the size and the line
 * at which its ink keeps clear of the words above and below.
 */
const arabic: Record<StampState, { size: number; line: number }> = {
  cleared: { size: 84, line: 90 },
  held: { size: 62, line: 95 },
  stopped: { size: 68, line: 95 },
};

/** An ink stamp with its word in both languages, the same stamp on both sides of the page. `at` is the time of the check. */
export function Stamp({ state, at }: { state: StampState; at?: string }) {
  const ink = useId();
  const { box, path } = look.stamp[state];
  const [width, height] = box;

  return (
    <div className={styles.stamp} data-state={state} data-testid="stamp">
      <svg viewBox={`0 0 ${width} ${height}`}>
        <defs>
          {/* Worn rubber: a rough edge, small gaps everywhere, patches where the ink is thin, and in wide
              strokes a paler middle, because a stamp presses its ink outwards. */}
          <filter id={ink} filterUnits="userSpaceOnUse" x="-6" y="-6" width={width + 12} height={height + 12}>
            <feTurbulence type="fractalNoise" baseFrequency="0.035" numOctaves="2" seed="11" result="patches" />
            <feTurbulence type="fractalNoise" baseFrequency="0.8" numOctaves="2" seed="3" result="grain" />
            <feDisplacementMap in="SourceGraphic" in2="grain" scale="1.5" xChannelSelector="R" yChannelSelector="G" result="rough" />
            <feGaussianBlur in="rough" stdDeviation="2" result="soft" />
            <feColorMatrix in="grain" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -9 6.75" result="gaps" />
            <feColorMatrix in="patches" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -2.6 2.42" result="thin" />
            <feColorMatrix in="soft" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -0.5 1.33" result="pressed" />
            <feComposite in="rough" in2="gaps" operator="in" />
            <feComposite in2="thin" operator="in" />
            <feComposite in2="pressed" operator="in" />
          </filter>
        </defs>
        <g filter={`url(#${ink})`}>
          <path className={styles.frame} d={path} />
          {/* The inner line is the same shape, about 10 units further in. */}
          <path className={styles.inner} d={path} transform={`translate(${width / 2} ${height / 2}) scale(0.93 0.885) translate(${-width / 2} ${-height / 2})`} />
          <text className={styles.name} x="150" y="38">
            Dir3 <tspan lang="ar">درع</tspan>
          </text>
          <text className={styles.arabic} x="150" y={arabic[state].line} fontSize={arabic[state].size} lang="ar">
            {stringsFor("ar").state[state]}
          </text>
          <text className={styles.latin} x="153" y="140" lang="en">
            {stringsFor("en").state[state]}
          </text>
          {at && (
            <text className={styles.date} x="150" y="160">
              {stampTime(at)}
            </text>
          )}
        </g>
      </svg>
    </div>
  );
}
