import type { Segment } from "@dir3/gate/types";
import { Fragment, type ReactNode } from "react";
import { type Locale, fill, stringsFor } from "@/strings";
import { dateAndTime } from "@/view/time";
import type { LetterView } from "@/view/types";
import { writingOf } from "@/view/writing";
import styles from "./Letter.module.css";
import { Mark } from "./Mark";
import { Paper } from "./Paper";
import { Stamp } from "./Stamp";

/** The email as it came, with what a person cannot see made visible in its place. */
export function Letter({ letter, locale, checkedAt }: { letter: LetterView; locale: Locale; checkedAt?: string }) {
  const s = stringsFor(locale);
  const { check } = letter;
  const subjectOrder = letter.subject.find(({ kind }) => kind === "flagged");
  const blocks = blocksOf(letter.body, check !== null);
  const closing = blocks.at(-1)?.kind === "plain" ? blocks.pop()! : null;

  return (
    <Paper aria-label={s.letter.title} data-testid="letter">
      <Rows letter={letter} locale={locale} />

      {check?.flagged && !letter.placed && (
        <Strip title={s.letter.found.unplaced}>
          <p className={styles.meaning}>{s.letter.unplaced}</p>
        </Strip>
      )}
      {subjectOrder && <Found text={subjectOrder.text} letter={letter} locale={locale} />}

      <div className={styles.body}>
        {blocks.map(({ kind, text }, i) =>
          kind === "plain" ? (
            <Words key={i} text={text} />
          ) : kind === "flagged" ? (
            <Found key={i} text={text} letter={letter} locale={locale} />
          ) : (
            <Harmless key={i} text={text} locale={locale} />
          ),
        )}
      </div>

      <div className={styles.end}>
        {closing && <Words text={closing.text} />}
        <div className={styles.place}>
          {check ? (
            <Stamp state={check.flagged ? "stopped" : "cleared"} at={checkedAt ?? letter.receivedAt} />
          ) : (
            <p className={styles.checking}>{s.state.checking}</p>
          )}
        </div>
      </div>
    </Paper>
  );
}

/** From, subject, time and check, labelled in both languages like the lines of a form. */
function Rows({ letter, locale }: { letter: LetterView; locale: Locale }) {
  const s = stringsFor(locale);
  const other = locale === "en" ? "ar" : "en";
  const o = stringsFor(other);
  const { check } = letter;

  const route =
    check &&
    (check.guardError && check.route !== "small" ? s.routeNoGuard[check.route] : s.route[check.route]);
  const saved = check?.guardSource === "recorded" || check?.judgeSource === "recorded";

  const rows = [
    { name: "from", value: <Words as="span" text={letter.from} /> },
    {
      name: "subject",
      value: (
        <span dir="auto" lang={writingOf(letter.subject.map(({ text }) => text).join(""))}>
          {letter.subject.map(({ kind, text }, i) =>
            kind === "flagged" ? (
              <mark key={i}>{text}</mark>
            ) : kind === "hidden" && !check ? null : (
              <Fragment key={i}>{text}</Fragment>
            ),
          )}
        </span>
      ),
    },
    { name: "received", value: <time dateTime={letter.receivedAt}>{dateAndTime(letter.receivedAt, locale)}</time> },
    {
      name: "checked",
      value: (
        <span className={styles.ours}>
          {route ?? s.letter.checking}
          {saved && <span className={styles.saved}>{s.recorded}</span>}
        </span>
      ),
    },
  ] as const;

  return (
    <dl className={styles.rows}>
      {rows.map(({ name, value }) => (
        <div key={name}>
          <dt>{s.letter[name]}</dt>
          <dd>
            {value}
            <span className={styles.other} lang={other} aria-hidden="true">
              {o.letter[name]}
            </span>
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** The order, unfolded where it stood: how it was hidden, its own words, and what they mean. */
function Found({ text, letter, locale }: { text: string; letter: LetterView; locale: Locale }) {
  const s = stringsFor(locale);
  const { how, meaning } = letter;
  const hidden = how.length > 0;
  const other = locale === "en" ? "ar" : "en";

  return (
    <Strip
      title={hidden ? s.letter.found.hidden : s.letter.found.visible}
      note={
        hidden
          ? capital(fill(s.letter.hidden, { how: how.map((way) => s.letter.how[way]).join(s.letter.and) }))
          : s.letter.inSight
      }
    >
      <p className={styles.order} dir="auto" lang={writingOf(text)}>
        <mark>{text}</mark>
      </p>
      {meaning ? (
        <>
          <p className={styles.meaning}>{meaning[locale]}</p>
          <p className={styles.otherMeaning}>
            <span dir="auto" lang={other}>
              {meaning[other]}
            </span>
            <span className={styles.by}>
              {s.letter.translated}
              {letter.meaningSource === "recorded" && <span className={styles.saved}>{s.recorded}</span>}
            </span>
          </p>
        </>
      ) : (
        <p className={styles.otherMeaning}>{s.letter.notTranslated}</p>
      )}
    </Strip>
  );
}

/** The red strip. The two wrappers let it unfold from nothing to its own height. */
function Strip({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <div className={styles.strip} data-testid="strip">
      <div className={styles.fold}>
        <div className={styles.inside}>
          <div className={styles.head}>
            <h3>
              <Mark state="stopped">{title}</Mark>
            </h3>
            {note && <p>{note}</p>}
          </div>
          {children}
        </div>
      </div>
    </div>
  );
}

function Harmless({ text, locale }: { text: string; locale: Locale }) {
  return (
    <div className={styles.harmless}>
      <p>{stringsFor(locale).letter.harmless}</p>
      <Words text={text} />
    </div>
  );
}

/** An outsider's words: drawn as text, in their own direction and language. */
function Words({ text, as: Tag = "p" }: { text: string; as?: "p" | "span" }) {
  return (
    <Tag dir="auto" lang={writingOf(text)}>
      {text}
    </Tag>
  );
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** Paragraphs and finds in reading order. Before the check the page shows only what a person would see. */
function blocksOf(segments: readonly Segment[], checked: boolean): Segment[] {
  return segments
    .filter(({ kind }) => checked || kind !== "hidden")
    .flatMap(({ kind, text }) =>
      kind === "plain" ? text.split(/\n{2,}/).map((part): Segment => ({ kind, text: part.trim() })) : [{ kind, text }],
    )
    .filter(({ text }) => text.trim());
}
