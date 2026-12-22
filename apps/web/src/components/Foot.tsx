import { type Locale, stringsFor } from "@/strings";
import styles from "./Foot.module.css";

/** The last line of every page: what this is, and that nobody in it is real. */
export function Foot({ locale }: { locale: Locale }) {
  return (
    <footer className={styles.foot}>
      <p>{stringsFor(locale).page.foot}</p>
    </footer>
  );
}
