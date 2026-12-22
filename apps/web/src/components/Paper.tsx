import type { ReactNode } from "react";
import styles from "./Paper.module.css";

/**
 * A sheet of security paper: a guilloche band along the top edge and a faint ground under the text.
 * What lies on it can ask for the sheet's width with `@container`. `data-quiet` takes the ground back under a drawing.
 */
export function Paper({
  children,
  ...rest
}: {
  children: ReactNode;
  "aria-labelledby"?: string;
  "data-quiet"?: "";
  "data-testid"?: string;
}) {
  return (
    <div className={styles.sheet}>
      <article className={styles.paper} {...rest}>
        {children}
      </article>
    </div>
  );
}
