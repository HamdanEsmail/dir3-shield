import type { ReactNode } from "react";
import styles from "./Paper.module.css";

/** A sheet of security paper: a guilloche band along the top edge and a faint ground under the text. */
export function Paper({ children, ...rest }: { children: ReactNode; "aria-label"?: string; "data-testid"?: string }) {
  return (
    <article className={styles.paper} {...rest}>
      {children}
    </article>
  );
}
