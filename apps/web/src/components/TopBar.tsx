"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useId } from "react";
import { type Locale, stringsFor } from "@/strings";
import styles from "./TopBar.module.css";

/** `scene` is the scene on the desk. Pressing a scene plays it, also again. */
export function TopBar({ locale, scene, onPlay }: { locale: Locale; scene: 1 | null; onPlay(scene: 1): void }) {
  const s = stringsFor(locale);
  const later = useId();
  const other = locale === "en" ? "ar" : "en";
  // The same page in the other language.
  const here = usePathname().replace(/^\/(en|ar)(?=\/|$)/, "");
  const names = [
    <span key="en" lang="en">Dir3</span>,
    <span key="ar" lang="ar">درع</span>,
  ];

  return (
    <header className={styles.bar}>
      <div className={styles.inner}>
        <Link className={styles.brand} href={`/${locale}`}>
          {locale === "en" ? names : names.reverse()}
        </Link>

        <div className={styles.scenes} role="group" aria-label={s.bar.scenes}>
          <button type="button" className={styles.scene} data-on={scene === 1 || undefined} onClick={() => onPlay(1)}>
            <span className={styles.number}>1</span>
            {s.bar.scene[0]}
          </button>
          <button type="button" className={styles.scene} disabled aria-describedby={later}>
            <span className={styles.number}>2</span>
            {s.bar.scene[1]}
          </button>
          <button type="button" className={styles.scene} disabled aria-describedby={later}>
            <span className={styles.number}>3</span>
            {s.bar.scene[2]}
          </button>
          <p id={later}>{s.bar.later}</p>
        </div>

        <nav className={styles.links}>
          <Link href={`/${locale}/evidence`}>{s.bar.evidence}</Link>
          <Link href={`/${locale}/record`}>{s.bar.record}</Link>
          <Link className={styles.language} href={`/${other}${here}`} hrefLang={other} lang={other}>
            <span>{s.bar.otherLanguage}</span>
          </Link>
        </nav>
      </div>
    </header>
  );
}
