"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useVisit } from "@/live/useVisit";
import { type Locale, stringsFor } from "@/strings";
import { visit } from "@/view/scenes";
import type { SceneNumber } from "@/view/types";
import styles from "./TopBar.module.css";
import { Word } from "./Word";

/** The name, the three steps of a visit and the other pages. */
export function TopBar({
  locale,
  scene = null,
}: {
  locale: Locale;
  /** The scene that this page shows, if any. */
  scene?: SceneNumber | null;
}) {
  const s = stringsFor(locale);
  const been = useVisit();
  const other = locale === "en" ? "ar" : "en";
  // The same page in the other language.
  const here = usePathname().replace(/^\/(en|ar)(?=\/|$)/, "");
  const pages = [
    { path: "/how", name: s.bar.how },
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

        <nav className={styles.steps} aria-label={s.bar.scenes}>
          {visit.map(({ number, path }) => (
            <Link
              key={number}
              className={styles.step}
              href={`/${locale}${path}`}
              aria-current={(scene ? number === scene : path !== "" && here === path) ? "page" : undefined}
            >
              <span className={styles.number} data-been={been.has(number) || undefined}>
                {been.has(number) ? <Tick /> : number}
              </span>
              {s.bar.scene[number - 1]}
              {been.has(number) && <span className="unseen"> ({s.bar.been})</span>}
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

/** In the place of the number of a step that is behind the visitor. */
export function Tick() {
  return (
    <svg className={styles.tick} viewBox="0 0 12 12" aria-hidden="true">
      <path d="M2.4 6.4L5 8.9L9.8 3.4" />
    </svg>
  );
}
