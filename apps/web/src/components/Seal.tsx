import { useId } from "react";
import { sealEdge, sealRings } from "@/design/seal";
import styles from "./Seal.module.css";

/**
 * The seal of a record entry, drawn from its hash. It says nothing that the entry's own words do not
 * say, so a screen reader skips it. `drawing` makes it draw itself once.
 */
export function Seal({ hash, size, drawing = false }: { hash: string; size: number; drawing?: boolean }) {
  const id = useId();
  // The drawing is 200 units wide. A line stays a hairline at every size, a little finer when small.
  const hairline = ((0.26 + size / 1000) * 200) / size;
  // Below 56 px half of the lines are enough; all of them would run together.
  const every = size < 56 ? 2 : 1;

  return (
    <svg
      className={drawing ? `${styles.seal} ${styles.drawing}` : styles.seal}
      viewBox="-100 -100 200 200"
      width={size}
      height={size}
      strokeWidth={hairline}
      aria-hidden="true"
    >
      <defs>
        {sealRings(hash).map(({ d }, k) => (
          <path key={k} id={`${id}${k}`} d={d} pathLength={1} />
        ))}
      </defs>
      {sealRings(hash).map(({ turns, colour }, k) => (
        <g key={k} className={styles[colour]}>
          {turns
            .filter((_, j) => j % every === 0)
            .map((turn, j) => (
              <use key={turn} href={`#${id}${k}`} transform={`rotate(${turn})`} style={{ "--line": j } as React.CSSProperties} />
            ))}
        </g>
      ))}
      <g className={styles.ink}>
        <circle className={styles.rim} r="97" pathLength={1} strokeWidth={hairline * 1.6} />
        <path className={styles.edge} d={sealEdge(hash)} strokeWidth={hairline * 1.3} />
      </g>
    </svg>
  );
}
