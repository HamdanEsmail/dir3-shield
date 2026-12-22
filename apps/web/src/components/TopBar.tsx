"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useReady } from "@/live/useReady";
import { type Locale, stringsFor } from "@/strings";
import { scenes as playable } from "@/view/scenes";
import type { SceneNumber } from "@/view/types";
import styles from "./TopBar.module.css";
import { Word } from "./Word";

/** The name, the scenes when there is a choice, and the other pages. Pressing a scene plays it, also again. */
export function TopBar({
  locale,
  scene,
  starting = false,
  scenes = playable,
  onPlay,
}: {
  locale: Locale;
  /** The scene on the desk. */
  scene: SceneNumber | null;
  /** Whether a press is on its way to the server. The page says so itself where the scene is seen. */
  starting?: boolean;
  scenes?: readonly SceneNumber[];
  onPlay(scene: SceneNumber): void;
}) {
  const s = stringsFor(locale);
  const ready = useReady();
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
      <div className={styles.inner} data-tabs={scenes.length > 1 || undefined}>
        <Link className={styles.brand} href={`/${locale}`}>
          {locale === "en" && latin}
          <Word />
          {locale === "ar" && latin}
        </Link>

        {scenes.length > 1 && (
          <div className={styles.scenes} role="group" aria-label={s.bar.scenes}>
            {scenes.map((number) => (
              <button
                key={number}
                type="button"
                className={styles.scene}
                data-on={number === scene || undefined}
                disabled={!ready}
                aria-disabled={starting}
                onClick={() => !starting && onPlay(number)}
              >
                <span className={styles.number}>{number}</span>
                {s.bar.scene[number - 1]}
              </button>
            ))}
            <p role="status">{starting && s.bar.starting}</p>
          </div>
        )}

        <nav className={styles.links}>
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
