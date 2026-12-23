"use client";

import { type Session, type Trouble, useCutOff } from "@/live/useSession";
import { type Locale, fill, stringsFor } from "@/strings";
import { waitOf } from "@/view/time";
import styles from "./Notice.module.css";

/** The button goes with its press, and the focus with it. It goes on from the page under the strip. */
function onward() {
  const page = document.querySelector("main")!;
  page.tabIndex = -1;
  page.focus({ preventScroll: true });
}

/** A strip under the top bar when something did not go through: what it was, and what can be done. */
export function Notice({ session, broken, locale }: { session: Session; broken: boolean; locale: Locale }) {
  // There is a connection to watch only in a browser.
  return session.key && <Strip trouble={broken ? { kind: "broken" } : session.trouble} locale={locale} />;
}

function Strip({ trouble, locale }: { trouble: Trouble | null; locale: Locale }) {
  const s = stringsFor(locale).trouble;
  const cutOff = useCutOff();
  // The strip is there before its text, or a screen reader would not notice the text.
  return (
    <div className={styles.notice} role="alert">
      {cutOff ? (
        <p>{s.unreachable}</p>
      ) : (
        trouble && (
          <>
            <p>
              {"ms" in trouble
                ? fill(s[trouble.kind === "wait" ? trouble.limit : "crowded"], { wait: waitOf(trouble.ms, locale) })
                : s[trouble.kind]}
            </p>
            {"again" in trouble && (
              <button
                type="button"
                onClick={() => {
                  trouble.again();
                  onward();
                }}
              >
                {s.retry}
              </button>
            )}
            {trouble.kind === "broken" && (
              <button type="button" onClick={() => location.reload()}>
                {s.reload}
              </button>
            )}
          </>
        )
      )}
    </div>
  );
}
