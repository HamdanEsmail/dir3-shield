import Link from "next/link";
import { type Locale, stringsFor } from "@/strings";
import { repository } from "@/view/repository";
import { pages } from "@/view/scenes";
import styles from "./Foot.module.css";

/** The end of every page: the other pages, the code, what this is, and that nobody in it is real. */
export function Foot({ locale }: { locale: Locale }) {
  const s = stringsFor(locale);
  return (
    <footer className={styles.foot}>
      <p>{s.page.foot}</p>
      <nav aria-label={s.page.more}>
        {pages.map((page) => (
          <Link key={page} href={`/${locale}/${page}`}>
            {s.bar[page]}
          </Link>
        ))}
        <a href={repository}>{s.page.code}</a>
      </nav>
    </footer>
  );
}
