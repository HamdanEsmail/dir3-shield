import Link from "next/link";
import type { ReactNode } from "react";
import { cssVariables, look } from "@/design/look";
import { type Locale, stringsFor } from "@/strings";
import styles from "./Lost.module.css";
import { Paper } from "./Paper";
import { Word } from "./Word";

/**
 * Stands in the place of a page that is not there or has broken down, with a way to the control room. When nobody knows
 * which language the visitor reads, it has both, like the form over a letter.
 */
export function Lost({
  says,
  locales,
  children,
}: {
  says: "lost" | "broken";
  locales: readonly Locale[];
  /** What else can be done. */
  children?: ReactNode;
}) {
  return (
    <main className={styles.lost}>
      <Paper>
        <p className={styles.name}>
          <span lang="en">Dir3</span> <Word />
        </p>
        <div className={styles.texts}>
          {locales.map((locale) => {
            const { page } = stringsFor(locale);
            return (
              <div key={locale} lang={locale} dir={locale === "ar" ? "rtl" : "ltr"} style={cssVariables(look, locale)}>
                <h1>{page[says]}</h1>
                <p>
                  {children}
                  <Link href={`/${locale}`}>{page.home}</Link>
                </p>
              </div>
            );
          })}
        </div>
      </Paper>
    </main>
  );
}
