"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { type Locale, stringsFor } from "@/strings";
import { scenes } from "@/view/scenes";
import type { SceneNumber } from "@/view/types";
import styles from "./TopBar.module.css";
import { Word } from "./Word";

/** The name, the scenes and the other pages. */
export function TopBar({
  locale,
  scene = null,
}: {
  locale: Locale;
  /** The scene that this page shows, if any. */
  scene?: SceneNumber | null;
}) {
  const s = stringsFor(locale);
  const other = locale === "en" ? "ar" : "en";
  // The same page in the other language.
  const here = usePathname().replace(/^\/(en|ar)(?=\/|$)/, "");
  const pages = [
    { path: "/try", name: s.bar.tryIt },
    { path: "/evidence", name: s.bar.evidence },
    { path: "/record", name: s.bar.record },
  ];
  const latin = <span lang="en">Dir3</span>;

  return (
    <header className={styles.bar}>
      <div className={styles.inner}>
        <Link className={styles.brand} href={`/${locale}`}>
          {locale === "en" && latin}
          <Word />
          {locale === "ar" && latin}
        </Link>

        <nav className={styles.scenes} aria-label={s.bar.scenes}>
          {scenes.map(({ number, path }) => (
            <Link
              key={number}
              className={styles.scene}
              href={`/${locale}${path}`}
              aria-current={number === scene ? "page" : undefined}
            >
              <span className={styles.number}>{number}</span>
              {s.bar.scene[number - 1]}
            </Link>
          ))}
        </nav>

        <nav className={styles.links} aria-label={s.bar.pages}>
          {pages.map(({ path, name }) => (
            <Link key={path} href={`/${locale}${path}`} aria-current={here === path ? "page" : undefined}>
              {name}
            </Link>
          ))}
          <Link className={styles.language} href={`/${other}${here}`} hrefLang={other} lang={other}>
            <span>{s.bar.otherLanguage}</span>
          </Link>
        </nav>
      </div>
    </header>
  );
}
