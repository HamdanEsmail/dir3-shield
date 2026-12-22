import { type CSSProperties } from "react";
import styles from "./Squares.module.css";

/** Emails in a row. Then two rows are those that look like orders, and the third the ordinary ones. */
const COLUMNS = 15;
/** From one square to the next, with the gap. */
const STEP = 7;

/** One square for each email, and it is dark when the email was stopped. `wave` says when the row fills up. */
export function Squares({ stopped, wave }: { stopped: boolean[]; wave: number }) {
  const [width, height] = [COLUMNS * STEP - 1, Math.ceil(stopped.length / COLUMNS) * STEP - 1];
  const at = stopped.map((_, i) => `M${(i % COLUMNS) * STEP} ${Math.floor(i / COLUMNS) * STEP}`);

  return (
    <div className={styles.squares} style={{ "--wave": wave } as CSSProperties} aria-hidden="true">
      <svg viewBox={`0 0 ${width} ${height}`}>
        <path className={styles.open} d={at.map((corner) => `${corner}m.5 .5h5v5h-5z`).join("")} />
      </svg>
      <svg viewBox={`0 0 ${width} ${height}`}>
        <path className={styles.dark} d={at.map((corner, i) => (stopped[i] ? `${corner}h6v6h-6z` : "")).join("")} />
      </svg>
    </div>
  );
}
