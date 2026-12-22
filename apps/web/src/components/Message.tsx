"use client";

import { Fragment, useId } from "react";
import { type Locale, fill, listed, stringsFor } from "@/strings";
import { type Passage, type Stretch, coveredIn, passagesOf } from "@/view/pieces";
import type { Stage } from "@/view/show";
import { meaningsBeside, writingOf } from "@/view/writing";
import styles from "./Message.module.css";
import { Paper } from "./Paper";
import { Begin, type Direction, Rows, Stamped, Strip, useFind } from "./Sheet";
import sheet from "./Sheet.module.css";
import { Words, wholeNumbers } from "./Words";

/**
 * Scene 2: the message that the assistant wants to send. The email in it stands there in two languages side by side,
 * English on the left and Arabic on the right, as on the forms of the country.
 */
export function Message({ stage, locale, onBegin }: { stage: Stage; locale: Locale; onBegin(): void }) {
  const s = stringsFor(locale);
  const title = useId();
  const { at, live, order, outgoing, checkedAt } = stage;
  const { isStamped, lands, strip, onPress } = useFind(at, outgoing !== null, live);
  const message = outgoing ?? order.message;
  const kinds = outgoing ? coveredIn(outgoing) : [];
  const ours: Direction = locale === "ar" ? "rtl" : "ltr";

  const passages = passagesOf(message, order.message);
  const lastFind = passages.findLastIndex((passage) => passage.some(({ stretches }) => stretches.some(({ covered }) => covered)));
  const closing = message.email && lastFind < passages.length - 1 ? passages.pop()! : null;
  const firstOfEmail = passages.findIndex(([{ lang } = { lang: null }]) => lang !== null);

  const stamp = isStamped && <Stamped state="held" at={checkedAt ?? undefined} lands={lands} />;
  const isOver = at === "settled" && outgoing === null;
  const paragraph = { locale, isShut: isStamped, isDrawn: strip.unfolds, slides: lands };

  return (
    <Paper aria-labelledby={title} data-testid="message">
      <h2 id={title} className="unseen">
        {s.scene2.sheet.title}
      </h2>
      <Rows
        locale={locale}
        rows={[
          {
            name: "to",
            label: ({ scene2 }) => scene2.sheet.to,
            value: (
              <span className={styles.value}>
                <bdi>{message.to}</bdi>{" "}
                {message.toStranger && <span className={styles.aside}>{s.scene2.sheet.stranger}</span>}
              </span>
            ),
          },
          {
            name: "sender",
            label: ({ scene2 }) => scene2.sheet.from,
            value: message.email && <Words as="span" text={order.from} />,
          },
          {
            name: "subject",
            label: ({ letter }) => letter.subject,
            value: <Subject {...{ stage, locale }} />,
          },
          {
            name: "rules",
            label: ({ letter }) => letter.checked,
            value: (
              <span className={sheet.ours}>
                {!outgoing ? s.state.unread : at === "settled" ? s.scene2.sheet.byRules : s.letter.checking}
              </span>
            ),
          },
        ]}
      />

      <div className={styles.body}>
        {passages.map((passage, i) => (
          <Fragment key={i}>
            {i === 0 && firstOfEmail !== 0 && <p className={styles.head}>{s.scene2.sheet.note}</p>}
            {i === firstOfEmail && (
              <div className={styles.heads}>
                {inOrder(["en", "ar"] as const, locale).map((lang) => (
                  <p key={lang} className={styles.head} dir={ours} data-column={lang}>
                    {lang === "en" ? s.letter.translated : s.scene2.sheet.original}
                  </p>
                ))}
              </div>
            )}
            <Paragraph passage={passage} {...paragraph} />
            {i === lastFind && (
              <Strip
                tone="held"
                dir={ours}
                {...strip}
                title={capital(fill(s.scene2.sheet.found, { what: listed(kinds.map((kind) => s.scene2.what[kind]), s.letter) }))}
                note={s.scene2.sheet.foundNote.map((sentence, i) => (
                  <Fragment key={i}>
                    <span>{sentence}</span>{" "}
                  </Fragment>
                ))}
                stamp={stamp}
              >
                {kinds.includes("emirates_id") && (
                  <>
                    <p className={sheet.meaning}>{s.scene2.sheet.need}</p>
                    <p className={sheet.consequence}>{fill(s.scene2.sheet.without, order.without)}</p>
                    <p className={sheet.translation}>{s.scene2.sheet.how}</p>
                  </>
                )}
              </Strip>
            )}
          </Fragment>
        ))}
      </div>

      <div className={styles.end} data-gives-way={(lastFind >= 0 && strip.unfolds) || undefined}>
        {closing && <Paragraph passage={closing} {...paragraph} />}
        {lastFind < 0 && !isOver && (
          <div className={`${sheet.place} ${styles.place} ${stamp ? "" : styles.begin}`}>
            {stamp || (
              <div className={sheet.box}>
                <Begin
                  isAsked={at !== "unread"}
                  asked={s.scene2.sheet.atWork}
                  onPress={() => {
                    onPress();
                    onBegin();
                  }}
                >
                  {s.scene2.sheet.begin}
                </Begin>
              </div>
            )}
          </div>
        )}
      </div>
    </Paper>
  );
}

/** The subject, and what it says when the page is in another language. */
function Subject({ stage: { order, outgoing, at }, locale }: { stage: Stage; locale: Locale }) {
  const { subject, email } = outgoing ?? order.message;
  const text = subject.map(({ text }) => text).join("");
  const writing = writingOf(text);
  const isShut = at === "stamped" || at === "settled";
  return (
    <span className={styles.value}>
      <bdi lang={writing}>
        <Stretches stretches={subject.map((piece) => ({ ...piece, words: null }))} {...{ locale, isShut }} />
      </bdi>{" "}
      {email &&
        order.meaning &&
        writing !== locale &&
        meaningsBeside(writing, locale).map((lang) => (
          <span key={lang} className={styles.aside} lang={lang} dir="auto">
            {order.meaning![lang]}
          </span>
        ))}
    </span>
  );
}

interface Shown {
  locale: Locale;
  /** Whether the bars lie over the words. */
  isShut: boolean;
  /** Whether the marks, and then the bars, are to be seen coming. */
  isDrawn?: boolean;
  slides?: boolean;
}

/** One paragraph: in both languages beside each other, or as the assistant wrote it. */
function Paragraph({ passage, ...shown }: { passage: Passage } & Shown) {
  if (passage[0]?.lang === null) {
    const { stretches } = passage[0];
    return (
      <p className={styles.own} dir="auto" lang={writingOf(stretches.map(({ text }) => text).join(""))}>
        <Stretches stretches={stretches} {...shown} />
      </p>
    );
  }
  return (
    <div className={styles.pair}>
      {inOrder(passage, shown.locale, ({ lang }) => lang).map(({ lang, stretches }) => (
        <p key={lang} lang={lang!} dir={lang === "ar" ? "rtl" : "ltr"} data-column={lang}>
          <Stretches stretches={stretches} {...shown} />
        </p>
      ))}
    </div>
  );
}

/**
 * The words of a paragraph. What Dir3 has found in them is marked, and then a bar lies over it that says as much of it as
 * may go out.
 */
function Stretches({ stretches, locale, isShut, isDrawn, slides }: { stretches: readonly Stretch[] } & Shown) {
  return stretches.map(({ text, covered, words }, i) => {
    if (!covered) return <Fragment key={i}>{wholeNumbers(text)}</Fragment>;
    // Where nobody knows the words, the mask stands there from the start.
    const isBar = isShut || words === null;
    return (
      <span key={i} className={styles.covered} data-slides={(slides && words !== null) || undefined} data-testid="covered">
        {words !== null && (
          <span className={styles.words} data-drawn={isDrawn || undefined} data-shut={isBar || undefined}>
            {words}
          </span>
        )}
        {isBar && (
          <span className={styles.bar} dir="ltr">
            {text}
            <span className="unseen" lang={locale}>
              {" "}
              {stringsFor(locale).scene2.sheet.covered}
            </span>
          </span>
        )}
      </span>
    );
  });
}

/** The page's own language comes before the other one, for those who hear the page and on a phone. */
function inOrder<Item>(items: readonly Item[], locale: Locale, langOf: (item: Item) => unknown = (item) => item): Item[] {
  return [...items].sort((a, b) => Number(langOf(b) === locale) - Number(langOf(a) === locale));
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
