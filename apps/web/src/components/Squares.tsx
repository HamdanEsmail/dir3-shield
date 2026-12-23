import { type CSSProperties } from "react";
import styles from "./Squares.module.css";

/** Emails in a row. Then two rows are those that look like orders, and the third the ordinary ones. */
const COLUMNS = 15;
/** From one square to the next, with the gap. */
const STEP = 7;

interface Props {
  stopped: boolean[];
  /** Those that were stopped only after Claude was asked. They are lighter. */
  asked?: boolean[];
  columns?: number;
  /** When the row fills up. Without it the squares are there from the start. */
  wave?: number;
}

/** One square for each email, and it is dark when the email was stopped. */
export function Squares({ stopped, asked = [], columns = COLUMNS, wave }: Props) {
  const [width, height] = [columns * STEP - 1, Math.ceil(stopped.length / columns) * STEP - 1];
  const at = stopped.map((_, i) => `M${(i % columns) * STEP} ${Math.floor(i / columns) * STEP}`);
  const full = (wanted: (i: number) => boolean) => at.map((corner, i) => (wanted(i) ? `${corner}h6v6h-6z` : "")).join("");

  return (
    <div
      className={styles.squares}
      data-wave={wave === undefined ? undefined : ""}
      style={{ "--wave": wave } as CSSProperties}
      aria-hidden="true"
    >
      <svg viewBox={`0 0 ${width} ${height}`}>
        <path className={styles.open} d={at.map((corner) => `${corner}m.5 .5h5v5h-5z`).join("")} />
      </svg>
      <svg viewBox={`0 0 ${width} ${height}`}>
        <path className={styles.dark} d={full((i) => !!stopped[i] && !asked[i])} />
        {asked.length > 0 && <path className={styles.asked} d={full((i) => !!stopped[i] && !!asked[i])} />}
      </svg>
    </div>
  );
}
