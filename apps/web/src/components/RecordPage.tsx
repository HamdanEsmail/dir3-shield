"use client";

import { type CSSProperties, useEffect, useId, useMemo, useRef, useState } from "react";
import { useRecord, useSession } from "@/live/useSession";
import { type Locale, fill, stringsFor } from "@/strings";
import { type Link, type Names, aboutOf, chainOf, oldEntry } from "@/view/chain";
import { stepOf } from "@/view/steps";
import { clockWithSeconds } from "@/view/time";
import { Mark } from "./Mark";
import { Page } from "./Page";
import { Paper } from "./Paper";
import styles from "./RecordPage.module.css";
import { Seal } from "./Seal";

/** The whole record, checked in the browser, and what becomes of its seals when someone changes one old entry. */
export function RecordPage({ locale, names }: { locale: Locale; names: Names }) {
  const s = stringsFor(locale).recordPage;
  const session = useSession();
  const { kept, broken } = useRecord(session);
  // Which entry says something else in this browser's copy. The server's record is never touched.
  const [changed, setChanged] = useState<number | null>(null);
  const { check, links } = useMemo(() => chainOf(kept ?? [], changed), [kept, changed]);
  const old = kept ? oldEntry(kept) : null;
  const last = links.at(-1);

  // What happens starts at the changed entry and runs on after it, so all of that has to be in sight.
  const chain = useRef<HTMLOListElement>(null);
  const dock = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const entry = changed && chain.current?.children[changed - 1];
    if (!entry) return;
    const { top, bottom } = entry.getBoundingClientRect();
    // On a small screen the button lies on the lower edge, else it stands above the chain.
    const button = dock.current!.getBoundingClientRect().top;
    const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const inSight = top >= 0 && bottom <= (button > top ? button : innerHeight);
    if (!inSight) entry.scrollIntoView({ behavior: calm ? "instant" : "smooth" });
  }, [changed]);

  return (
    <Page session={session} broken={broken} locale={locale}>
      <div className={styles.top}>
        <div className={styles.verdict}>
          <h1 aria-live="polite" data-waits={!last || undefined}>
            {!last
              ? s.coming
              : check.ok
                ? fill(s.holds, { count: links.length })
                : fill(changed === null ? s.untrusted : s.broken, { n: check.n })}
          </h1>
          {/* Both texts keep their place, so nothing below moves when one takes the other's. */}
          <div className={styles.either}>
            <p data-on={changed === null || undefined}>
              {!check.ok && changed === null && `${s.received} `}
              {s.text} {last && s.workedOut}
            </p>
            <Changed link={links.find(({ kept }) => kept.n === (changed ?? old?.n))} on={changed !== null} locale={locale} />
          </div>
          <div ref={dock} className={styles.dock}>
            <button type="button" disabled={!old} onClick={() => setChanged(changed === null ? old!.n : null)}>
              {changed === null ? s.change : s.restore}
            </button>
          </div>
        </div>
        <LastSeal kept={last?.kept.hash} now={changed === null ? undefined : last?.now.hash} locale={locale} />
      </div>

      <ol ref={chain} className={styles.chain} data-testid="chain">
        {links.map((link, i) => (
          <Entry
            key={link.kept.n}
            link={link}
            linked={{ from: i > 0 && links[i - 1]!.holds, to: link.holds && link !== last }}
            // One seal after the other, like dominoes. In a long record the later ones fall together.
            after={Math.min(changed === null ? 0 : i + 1 - changed, 9) * 140}
            names={names}
            locale={locale}
          />
        ))}
      </ol>
      <p className={styles.times}>{s.times}</p>
    </Page>
  );
}

function Changed({ link, on, locale }: { link: Link | undefined; on: boolean; locale: Locale }) {
  const s = stringsFor(locale).recordPage;
  if (!link) return null;
  // While nothing is changed, both are the same words. The place that they take is about right.
  const [before, now] = [link.kept, link.now].map((entry) => stepOf(entry, [], locale).record);
  return (
    <p data-on={on || undefined}>
      {fill(s.changed, { n: link.kept.n, before: before!, now: now! })} {s.besides}
    </p>
  );
}

/** The seal of an entry, and beside it the one that the entry gets now when the two differ. */
function Entry({
  link,
  linked,
  after,
  names,
  locale,
}: {
  link: Link;
  /** Whether a line joins it to the entry before it and to the one after it. */
  linked: { from: boolean; to: boolean };
  /** When its new seal begins to draw itself, in milliseconds. */
  after: number;
  names: Names;
  locale: Locale;
}) {
  const s = stringsFor(locale);
  const { kept, now, holds } = link;
  // In a record that came broken, an entry after the break may well fit its own seal.
  const isOther = now.hash !== kept.hash;
  const words = stepOf(kept, [], locale).record;
  const wordsNow = stepOf(now, [], locale).record;

  return (
    <li
      className={styles.entry}
      data-broken={!holds || undefined}
      data-from={linked.from || undefined}
      data-to={linked.to || undefined}
    >
      <figure data-testid="seal">
        <Seal hash={kept.hash} size={120} />
        {isOther && <figcaption>{s.recordPage.kept}</figcaption>}
      </figure>
      {isOther && (
        <figure data-testid="seal" style={{ "--after": `${after}ms` } as CSSProperties}>
          <Seal hash={now.hash} size={120} drawing />
          <figcaption>{s.recordPage.now}</figcaption>
        </figure>
      )}
      <div className={styles.words}>
        <p>
          {words === wordsNow ? (
            words
          ) : (
            <>
              <del>{words}</del> <ins>{wordsNow}</ins>
            </>
          )}
        </p>
        <p>{aboutOf(kept, names, locale)}</p>
        <p>{fill(s.record.entry, { n: kept.n, time: clockWithSeconds(kept.at) })}</p>
        {isOther && <Mark state="declined">{s.recordPage.noMatch}</Mark>}
      </div>
    </li>
  );
}

/** The slip to note the last seal from: whoever seals a changed record again ends in another one. */
function LastSeal({ kept, now, locale }: { kept: string | undefined; now: string | undefined; locale: Locale }) {
  const s = stringsFor(locale).recordPage;
  const title = useId();
  // Which seal was to be copied: after another entry the last one is another.
  const [copy, setCopy] = useState<{ hash: string; came: "copied" | "byHand" } | null>(null);
  const copyIt = async (hash: string) => {
    try {
      await navigator.clipboard.writeText(hash);
      setCopy({ hash, came: "copied" });
    } catch {
      setCopy({ hash, came: "byHand" });
    }
  };

  return (
    <div className={styles.slip} data-testid="last-seal">
      <Paper aria-labelledby={title}>
        <h2 id={title}>{s.last}</h2>
        <Characters hash={kept} />
        <div className={styles.either}>
          <div data-on={now === undefined || undefined} className={styles.copy}>
            <button type="button" disabled={!kept} onClick={() => copyIt(kept!)}>
              {s.copy}
            </button>
            <p role="status">{copy && copy.hash === kept && s[copy.came]}</p>
          </div>
          <div data-on={now !== undefined || undefined}>
            <p>{s.lastNow}</p>
            <Characters hash={now} />
          </div>
        </div>
        <p className={styles.honest}>{s.honest}</p>
      </Paper>
    </div>
  );
}

/** 64 characters in eight groups. They stay one word, so whoever marks and copies them gets no gaps. */
function Characters({ hash = "" }: { hash: string | undefined }) {
  return (
    <p className={styles.characters} dir="ltr">
      {hash.match(/.{8}/g)?.map((group, i) => <span key={i}>{group}</span>)}
    </p>
  );
}
