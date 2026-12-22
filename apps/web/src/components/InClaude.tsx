"use client";

import Link from "next/link";
import { Fragment, type ReactNode, useEffect, useRef, useState } from "react";
import type { Question as Asked } from "@dir3/connector/words";
import { useCopy } from "@/live/useCopy";
import { useLink } from "@/live/useLink";
import { useSession } from "@/live/useSession";
import { type Locale, stringsFor } from "@/strings";
import type { Names } from "@/view/chain";
import { type Row, rowsOf } from "@/view/link";
import { isAnswer } from "@/view/steps";
import { clockWithSeconds } from "@/view/time";
import styles from "./InClaude.module.css";
import { Sign } from "./Mark";
import { Page } from "./Page";
import { Paper } from "./Paper";
import { Question } from "./Question";
import { Seal } from "./Seal";
import { Tick } from "./TopBar";
import { Word } from "./Word";

/** Opens the form that adds a connector to Claude, filled in. Nothing is added before the person says so there. */
const formFor = (address: string): string =>
  `https://claude.ai/customize/connectors?${new URLSearchParams({
    modal: "add-custom-connector",
    connectorName: "Dir3",
    connectorUrl: address,
  })}`;

/** The link for the visitor's own Claude, and beside it, live, what that Claude does with it. */
export function InClaude({ locale, names, example }: { locale: Locale; names: Names; example: Asked }) {
  const all = stringsFor(locale);
  const s = all.claude;
  const session = useSession();
  const { key, view, broken, answer, startOver } = useLink(session);
  const address = key ? `${location.origin}/${locale}/mcp/${key}` : undefined;

  const rows = view ? rowsOf(view, names, locale) : [];
  const question = view?.questions[0] ?? null;
  // What became of the answer that was given on this page, until something else happens.
  const [came, setCame] = useState<"taken" | "late" | null>(null);
  const word = came === "late" ? all.desk.late : came && rows[0] && isAnswer(rows[0].entry) ? s.again : null;

  // A question that is answered here takes its buttons with it, and the focus.
  const heading = useRef<HTMLHeadingElement>(null);
  const isAnswered = useRef(false);
  useEffect(() => {
    if (question || !isAnswered.current) return;
    isAnswered.current = false;
    if (document.activeElement === document.body) heading.current?.focus({ preventScroll: true });
  }, [question]);

  return (
    <Page session={session} broken={broken} locale={locale}>
      <div className={styles.sides}>
        <div>
          <h1 className={styles.title}>{s.title}</h1>
          <p className={styles.text}>{s.text}</p>
          <ol className={styles.steps}>
            <Step n={1} isDone={Boolean(view)} title={s.add.title} locale={locale}>
              <a className={styles.add} href={address && formFor(address)} target="_blank" rel="noreferrer">
                {s.add.open}
              </a>
              <p>{s.add.text}</p>
              <p className={styles.aside}>{s.add.free}</p>
              <p className={styles.byHand}>{s.add.byHand}</p>
              <ToPaste text={address} locale={locale} data-testid="address" />
            </Step>
            <Step n={2} isDone={rows.length > 0} title={s.ask.title} locale={locale}>
              <ul className={styles.prompts}>
                {s.ask.prompts.map((prompt) => (
                  <Prompt key={prompt.say} {...prompt} locale={locale} />
                ))}
              </ul>
            </Step>
            <Step n={3} isDone={rows.some(({ entry }) => isAnswer(entry))} title={s.answer.title} locale={locale}>
              <p>{s.answer.text}</p>
            </Step>
          </ol>
        </div>

        <div className={styles.side}>
          {question && (
            <section className={styles.asks} data-rises="" aria-label={all.desk.title} data-testid="desk">
              <Question
                key={question.id}
                question={question}
                covered={question.covered}
                note={s.both}
                locale={locale}
                busy={session.isBusy("answer")}
                onAnswer={(id, said) => {
                  isAnswered.current = true;
                  answer(id, said, setCame);
                }}
              />
            </section>
          )}
          <div className={styles.sheet}>
            <Paper data-testid="sheet">
              <Line isConnected={Boolean(view)} locale={locale} />
              <h2 ref={heading} tabIndex={-1} className={styles.heading}>
                {s.sheet.title}
              </h2>
              <p role="status" className={styles.word}>
                {word}
              </p>
              {rows.length === 0 && (
                <div className={styles.nothing}>
                  <p>{view ? s.sheet.ready : s.sheet.nothing}</p>
                  <Example question={example} text={s.sheet.example} />
                </div>
              )}
              <Rows rows={rows} isHere={view !== undefined} locale={locale} />
              {rows.length > 0 && (
                <button
                  type="button"
                  className={styles.over}
                  disabled={session.isBusy("startOver")}
                  onClick={() => {
                    setCame(null);
                    startOver();
                  }}
                >
                  {s.sheet.startOver}
                </button>
              )}
            </Paper>
          </div>
        </div>
      </div>

      <div className={styles.notes}>
        {(["own", "kept"] as const).map((name) => (
          <section key={name}>
            <h2>{s.notes[name].title}</h2>
            <p>{s.notes[name].text}</p>
          </section>
        ))}
        <section>
          <h2>{s.notes.none.title}</h2>
          <p>
            {s.notes.none.text} <Link href={`/${locale}`}>{s.scene}</Link>
          </p>
        </section>
        <section className={styles.code}>
          <h2>{s.notes.code.title}</h2>
          <p>{s.notes.code.text}</p>
          <ToPaste text={address && `claude mcp add --transport http dir3 ${address}`} locale={locale} />
        </section>
      </div>
    </Page>
  );
}

function Step({
  n,
  isDone,
  title,
  locale,
  children,
}: {
  n: number;
  isDone: boolean;
  title: string;
  locale: Locale;
  children: ReactNode;
}) {
  return (
    <li className={styles.step}>
      <span className={styles.number} data-done={isDone || undefined} aria-hidden="true">
        {isDone ? <Tick /> : n}
      </span>
      <h2>
        {title}
        {isDone && <span className="unseen"> ({stringsFor(locale).bar.been})</span>}
      </h2>
      <div className={styles.what}>{children}</div>
    </li>
  );
}

/** Something to tell Claude. The whole of it is the button that copies it. */
function Prompt({ say, what, locale }: { say: string; what: string; locale: Locale }) {
  const { page } = stringsFor(locale);
  const { came, copy } = useCopy(say);
  return (
    <li>
      <button type="button" onClick={copy}>
        <span>{say}</span>
        <span className={styles.copy} aria-live="polite">
          {came === "copied" ? page.copied : page.copy}
        </span>
      </button>
      <p>{came === "byHand" ? page.byHand : what}</p>
    </li>
  );
}

/** One line to paste somewhere else. A press on it marks all of it, for a browser that copies nothing. */
function ToPaste({ text, locale, ...rest }: { text: string | undefined; locale: Locale; "data-testid"?: string }) {
  const { page } = stringsFor(locale);
  const { came, copy } = useCopy(text);
  return (
    <>
      <div className={styles.paste}>
        <p dir="ltr" {...rest}>
          {/* A line may end after the site, not at the hyphen in its name. */}
          {text?.split(/(https?:\/\/[^/]+)/).map((part, at) =>
            at === 1 ? (
              <Fragment key="site">
                <span className={styles.site}>{part}</span>
                <wbr />
              </Fragment>
            ) : (
              part
            ),
          )}
        </p>
        <button type="button" className={styles.copy} disabled={!text} onClick={copy}>
          <span aria-live="polite">{came === "copied" ? page.copied : page.copy}</span>
        </button>
      </div>
      {came === "byHand" && (
        <p role="status" className={styles.aside}>
          {page.byHand}
        </p>
      )}
    </>
  );
}

/** From the mailbox through Dir3 to the visitor's Claude. The last part of the line closes when the app has come. */
function Line({ isConnected, locale }: { isConnected: boolean; locale: Locale }) {
  const { mailbox, own, waiting, connected } = stringsFor(locale).claude.sheet;
  return (
    <div className={styles.line} data-connected={isConnected || undefined}>
      <span>{mailbox}</span>
      <span className={styles.rail} />
      <Word />
      <span className={styles.rail} data-own="" />
      <span className={styles.own}>
        {own}
        <span role="status">{isConnected ? connected : waiting}</span>
      </span>
    </div>
  );
}

/** What the question looks like where Claude shows it: a text and two answers to choose from. */
function Example({ question: { message, title, yes, no }, text }: { question: Asked; text: string }) {
  return (
    <figure className={styles.example}>
      <figcaption>{text}</figcaption>
      <div>
        <p>{message}</p>
        <p>{title}</p>
        <ul>
          <li>{yes}</li>
          <li>{no}</li>
        </ul>
      </div>
    </figure>
  );
}

/** Each step with its seal, the newest one on top. The seals hang together like those of the record. */
function Rows({ rows, isHere, locale }: { rows: Row[]; isHere: boolean; locale: Locale }) {
  const { hidden } = stringsFor(locale).claude.sheet;
  // A seal draws itself when its step is taken before the visitor's eyes, not when the page brings an old one.
  const [old, setOld] = useState<number | null>(null);
  if (isHere && old === null) setOld(rows[0]?.entry.n ?? 0);

  return (
    <ol reversed className={styles.rows} aria-live="polite" data-testid="steps">
      {rows.map(({ entry, mark, state, did, about, note }) => (
        <li key={entry.n} data-state={mark}>
          <Seal hash={entry.hash} size={56} drawing={old !== null && entry.n > old} />
          <div>
            <p className={styles.did}>
              <Sign state={mark} />
              <span>
                <span className="unseen">{state}: </span>
                {did}
              </span>
            </p>
            {about && <p>{about}</p>}
            <p className={styles.note}>
              {note} {entry.kind === "email_stopped" && <Link href={`/${locale}`}>{hidden}</Link>}
            </p>
          </div>
          <time dateTime={entry.at}>{clockWithSeconds(entry.at)}</time>
        </li>
      ))}
    </ol>
  );
}
