"use client";

import Link from "next/link";
import { Fragment, type ReactNode, useEffect, useId, useRef, useState } from "react";
import type { Question as Asked } from "@dir3/connector/words";
import { useCopy } from "@/live/useCopy";
import { useLink } from "@/live/useLink";
import { useSession } from "@/live/useSession";
import { type Locale, stringsFor } from "@/strings";
import type { Names } from "@/view/chain";
import { type Row, rowsOf } from "@/view/link";
import { isAnswer } from "@/view/steps";
import { clockWithSeconds } from "@/view/time";
import type { LinkView } from "@/view/types";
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
  const isFresh = rows.length === 0;
  const newest = rows[0]?.entry.n ?? 0;
  const question = view?.questions[0] ?? null;

  // What became of the answer that was given on this page, and the newest step at that time. It is said until something
  // else happens: another step, or another question.
  const [came, setCame] = useState<{ how: "taken" | "late"; to: string; at: number | null } | null>(null);
  if (came?.at === null) setCame({ ...came, at: newest });
  const isNews = came?.at === newest && (question === null || question.id === came.to);
  const word = isNews && (came.how === "late" ? all.desk.late : s.again);

  // An answer takes its buttons with it, "Start over" goes with its press, and the focus with them. It goes on from the
  // next question, or from the list.
  const heading = useRef<HTMLHeadingElement>(null);
  const pressed = useRef(false);
  useEffect(() => {
    if (!pressed.current) return;
    pressed.current = false;
    if (document.activeElement !== document.body) return;
    (document.getElementById("question") ?? heading.current)?.focus({ preventScroll: true });
  }, [question?.id, isFresh]);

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
            <Step n={2} isDone={!isFresh} title={s.ask.title} locale={locale}>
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
                  pressed.current = true;
                  answer(id, said, (how) => setCame({ how, to: id, at: null }));
                }}
              />
            </section>
          )}
          <div className={styles.sheet}>
            <Paper data-testid="sheet">
              <Line view={view} locale={locale} />
              <h2 ref={heading} tabIndex={-1} className={styles.heading}>
                {s.sheet.title}
              </h2>
              <p role="status" className={styles.word}>
                {word}
              </p>
              {isFresh && (
                // Before the server has answered, nobody knows whether an app has come. So the page says neither.
                <div className={styles.nothing} data-waits={view === undefined || undefined}>
                  <p>{view ? s.sheet.ready : s.sheet.nothing}</p>
                  <Example question={example} text={s.sheet.example} />
                </div>
              )}
              <Rows rows={rows} isHere={view !== undefined} locale={locale} />
              {!isFresh && (
                <div className={styles.under}>
                  <button
                    type="button"
                    disabled={session.isBusy("startOver")}
                    onClick={() => {
                      pressed.current = true;
                      setCame(null);
                      startOver();
                    }}
                  >
                    {s.sheet.startOver}
                  </button>
                  <p>{all.recordPage.times}</p>
                </div>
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

/** Something to tell Claude. */
function Prompt({ say, what, locale }: { say: string; what: string; locale: Locale }) {
  return (
    <li>
      <ToCopy text={say} locale={locale}>
        {say}
      </ToCopy>
      <p>{what}</p>
    </li>
  );
}

/** One line to paste somewhere else. */
function ToPaste({ text, locale, ...rest }: { text: string | undefined; locale: Locale; "data-testid"?: string }) {
  return (
    <ToCopy text={text} dir="ltr" locale={locale} {...rest}>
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
    </ToCopy>
  );
}

/** A text and the button that copies it. A press on the text marks all of it, for a browser that copies nothing. */
function ToCopy({
  text,
  locale,
  children,
  ...rest
}: {
  text: string | undefined;
  dir?: "ltr";
  locale: Locale;
  children: ReactNode;
  "data-testid"?: string;
}) {
  const { page } = stringsFor(locale);
  const { came, copy } = useCopy(text);
  const id = useId();
  return (
    <>
      <div className={styles.paste}>
        <p id={id} {...rest}>
          {children}
        </p>
        <button type="button" disabled={!text} aria-describedby={id} onClick={copy}>
          {came === "copied" ? page.copied : page.copy}
        </button>
      </div>
      <p role="status" className={came === "byHand" ? styles.aside : "unseen"}>
        {came && page[came]}
      </p>
    </>
  );
}

/** From the mailbox through Dir3 to the visitor's Claude. The last part of the line closes when the app has come. */
function Line({ view, locale }: { view: LinkView | null | undefined; locale: Locale }) {
  const { mailbox, own, waiting, connected } = stringsFor(locale).claude.sheet;
  return (
    <div className={styles.line} data-connected={view ? "" : undefined}>
      <span>{mailbox}</span>
      <span className={styles.rail} />
      <Word />
      <span className={styles.rail} data-own="" />
      <span className={styles.own}>
        {own}
        <span role="status">{view === undefined ? "\u00a0" : view ? connected : waiting}</span>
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
