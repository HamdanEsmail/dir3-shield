import { type MarkState, look } from "@/design/look";
import styles from "./Mark.module.css";

/** A state as a small sign and a word: the word says it, the sign repeats the shape of the stamp. */
export function Mark({ state, children }: { state: MarkState; children: string }) {
  const { frame, sign, solid } = look.mark[state];
  return (
    <span className={styles.mark} data-state={state}>
      <svg viewBox="0 0 20 20" aria-hidden="true">
        <path className={solid ? styles.solid : styles.line} d={frame} />
        <path className={solid ? styles.cut : styles.line} d={sign} />
      </svg>
      {children}
    </span>
  );
}
