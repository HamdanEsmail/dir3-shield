import type { ReactNode } from "react";
import styles from "./Part.module.css";

interface Props {
  id: string;
  title: string;
  /** The large number of the part, "97 of 100", and the words that go on from it. */
  count: string;
  first: string;
  /** What else it says, under the number. */
  children: ReactNode;
  /** The paper beside the words. */
  sheet: ReactNode;
}

/** A part of the evidence page: a test in words, and beside them the sheet that shows it. */
export function Part({ id, title, count, first, children, sheet }: Props) {
  return (
    <section className={styles.part} id={id} aria-labelledby={`${id}-title`}>
      <div className={styles.words}>
        <h2 id={`${id}-title`}>{title}</h2>
        <p className={styles.first}>
          <b>{count}</b> {first}
        </p>
        {children}
      </div>
      {sheet}
    </section>
  );
}
