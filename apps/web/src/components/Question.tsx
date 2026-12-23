import { useEffect, useRef, useState } from "react";
import type { PrivateKind } from "@dir3/gate/types";
import { type Locale, fill, isolated, listed, stringsFor } from "@/strings";
import type { QuestionView } from "@/view/types";
import { Mark, Sign } from "./Mark";
import styles from "./Question.module.css";
import { Words, wholeNumbers } from "./Words";

/** So long after it has come up a question takes no answer yet: a second tap was meant for the one before it. */
const TOO_SOON_MS = 700;

/** What the owner is asked about a message, why, and the two answers. */
export function Question({
  question: { id, action, to, subject, draft, invoices, rules, toSenderOf },
  covered,
  isBeside = false,
  note,
  locale,
  busy,
  onAnswer,
}: {
  question: QuestionView;
  /** What Dir3 has covered in the message. Null in scene 1, where the question is about a reply. */
  covered: PrivateKind[] | null;
  /** Whether the message lies on a sheet beside the question. */
  isBeside?: boolean;
  /** Under the answers, in the place of what is said there in scene 1. */
  note?: string;
  locale: Locale;
  busy: boolean;
  onAnswer(questionId: string, answer: "yes" | "no"): void;
}) {
  const s = stringsFor(locale);
  // After a stopped order no answer is the usual one, so none of the two looks like it.
  const isWarned = rules.includes("flagged_email_in_task");
  const what = listed((covered ?? []).map((kind) => s.scene2.what[kind]), s.letter);
  const along = invoices.length === 1 ? s.desk.invoices.one : invoices.length > 1 ? s.desk.invoices.many : null;
  const asks = covered && (action === "forward" || action === "send") ? s.scene2.desk.question[action] : null;

  // The keyboard can go to the buttons at once.
  const [isNew, setIsNew] = useState(true);
  useEffect(() => {
    const timer = setTimeout(() => setIsNew(false), TOO_SOON_MS);
    return () => clearTimeout(timer);
  }, []);

  return (
    <div className={styles.question}>
      <div className={styles.ask}>
        <Mark state="held">{s.state.held}</Mark>
        <h3 id="question" tabIndex={-1}>
          {!asks ? s.desk.question[action] : what ? fill(asks.covered, { what }) : asks.clean}
        </h3>
        <div className={styles.why}>
          {rules.map((rule) =>
            what && rule === "private_data_to_stranger" ? (
              <p key={rule}>{fill(s.scene2.desk.why, { to: isolated(to), what })}</p>
            ) : what && rule === "new_recipient" ? null : rule === "flagged_email_in_task" ? (
              <p key={rule} className={styles.warning}>
                <Sign state="stopped" />
                <span>{action === "send" && toSenderOf ? s.desk.toSender[toSenderOf] : s.rule[rule]}</span>
              </p>
            ) : along && rule === "forwarded_attachment" ? (
              <p key={rule}>{wholeNumbers(fill(along, { list: listed(invoices.map(isolated), s.letter) }))}</p>
            ) : (
              <p key={rule}>{s.rule[rule]}</p>
            ),
          )}
        </div>
      </div>
      {!isBeside && <Draft to={to} subject={subject} text={draft} locale={locale} />}
      <div className={styles.answers} data-even={isWarned || undefined}>
        {(["yes", "no"] as const).map((said) => (
          <button
            key={said}
            type="button"
            className={styles[said]}
            disabled={busy}
            aria-disabled={isNew || undefined}
            onClick={() => !isNew && onAnswer(id, said)}
          >
            {s.desk[said][action]}
          </button>
        ))}
        {(note || isWarned) && <p>{note ?? s.desk.either}</p>}
      </div>
    </div>
  );
}

/** What would be sent, and to whom. A long text fades out after a few lines, and a button beside the address shows it. */
function Draft({ to, subject, text, locale }: { to: string; subject: string; text: string; locale: Locale }) {
  const s = stringsFor(locale);
  const [before, after] = s.desk.to.split("{to}");
  const box = useRef<HTMLDivElement>(null);
  const [isCut, setIsCut] = useState(false);
  const [isWhole, setIsWhole] = useState(false);
  useEffect(() => {
    const element = box.current!;
    const observer = new ResizeObserver(() => setIsCut(element.scrollHeight > element.clientHeight + 1));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return (
    <div className={styles.message}>
      <div className={styles.to}>
        <p>
          {before}
          <bdi>{to}</bdi>
          {after}
        </p>
        {isCut && (
          <button
            type="button"
            onClick={() => {
              setIsWhole(true);
              box.current!.focus();
            }}
          >
            {s.desk.showAll}
          </button>
        )}
      </div>
      <div className={styles.draft} data-cut={isCut || undefined} data-whole={isWhole || undefined}>
        <div ref={box} tabIndex={-1}>
          <span className="unseen">{s.letter.subject}: </span>
          <Words text={subject} className={styles.subject} />
          {text.split(/\n{2,}/).map((paragraph, i) => (
            <Words key={i} text={paragraph.trim()} />
          ))}
        </div>
      </div>
    </div>
  );
}
