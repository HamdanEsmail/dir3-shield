import type { ReactNode } from "react";
import styles from "./Paper.module.css";

/**
 * A sheet of security paper: a guilloche band along the top edge and a faint ground under the text.
 * What lies on it can ask for the sheet's width with `@container`.
 */
export function Paper({ children, ...rest }: { children: ReactNode; "aria-labelledby"?: string; "data-testid"?: string }) {
  return (
    <div className={styles.sheet}>
      <article className={styles.paper} {...rest}>
        {children}
      </article>
    </div>
  );
}
