"use client";

import { type ReactNode, type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import { look } from "@/design/look";
import { isCalm } from "@/live/calm";
import { useCame } from "@/live/useCame";
import { type Locale, fill, stringsFor } from "@/strings";
import type { Stage } from "@/view/show";
import { Activity } from "./Activity";
import styles from "./ControlRoom.module.css";
import { Desk } from "./Desk";
import { Foot } from "./Foot";
import { Headline } from "./Headline";
import { Inbox } from "./Inbox";
import { Letter } from "./Letter";
import { Message } from "./Message";
import { RecordStrip } from "./RecordStrip";
import { TopBar } from "./TopBar";
import { bringIntoView } from "./scroll";

/**
 * The whole screen at one moment. The source has the order in which it is read: the question over the sheet, the sheet,
 * what the assistant asks the owner, what it did, the record, and then the other emails.
 */
export function ControlRoom({
  stage,
  locale,
  guardStandIn = stage.standIn,
  notice,
  busy,
  late,
  onPlay,
  onAnswer,
  onDeviceOnly,
}: {
  stage: Stage;
  locale: Locale;
  /** Whether the small guard's saved scores were written by hand, as `stage.standIn` tells it of the assistant's answers. */
  guardStandIn?: boolean;
  /** Stands under the top bar when something did not go through. */
  notice?: ReactNode;
  /** Whether an answer is on its way, and whether the last one came too late. */
  busy?: boolean;
  late?: boolean;
  /** Plays the scene that is on the desk, from its start. */
  onPlay(): void;
  onAnswer(questionId: string, answer: "yes" | "no"): void;
  onDeviceOnly(on: boolean): void;
}) {
  const { scene, letter, at, live, question, without } = stage;
  const { opening } = stringsFor(locale);
  const { invoices, count, newer } = without;
  const [seen, setSeen] = useState(false);

  // Whoever plays the scene again from further down sees it from its start. "Play it again" goes with its press, and the
  // focus with it: then the button on the sheet has it, as when the scene was played before.
  const headline = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const begun = useRef(false);
  const begin = () => {
    begun.current = true;
    onPlay();
  };
  const begins = live && at === "checking";
  useEffect(() => {
    if (!begins) return;
    if (headline.current!.getBoundingClientRect().bottom < 0) bringIntoView(headline.current!);
    const isLost = begun.current && document.activeElement === document.body;
    if (isLost) sheet.current!.querySelector("button")?.focus({ preventScroll: true });
  }, [begins]);

  const desk = useRef<HTMLDivElement>(null);
  const activity = useRef<HTMLDivElement>(null);
  useSlide(desk, activity);

  // On small screens the question comes up from the lower edge. It does not cover what the visitor has just read.
  const cameToAsk = useCame(question !== null, question === null && at !== "unread");
  useEffect(() => {
    if (!cameToAsk) return;
    if (getComputedStyle(desk.current!).position !== "sticky") return bringIntoView(desk.current!);
    const find = document.querySelector("[data-find]");
    const { top = 0, bottom = 0 } = find?.getBoundingClientRect() ?? {};
    if (find && bottom > 0 && top < innerHeight) bringIntoView(find, { covered: desk.current!.offsetHeight });
  }, [cameToAsk]);

  return (
    <div className={styles.room}>
      <TopBar locale={locale} scene={scene} />
      {notice}
      <main className={styles.main}>
        <div className={styles.wide}>
          <Headline ref={headline} stage={stage} locale={locale} seen={seen} />
          <div className={styles.columns}>
            <div ref={sheet} className={styles.sheet}>
              {scene === 1 ? (
                <Letter
                  key={letter.emailId}
                  letter={letter}
                  locale={locale}
                  checkedAt={stage.checkedAt ?? undefined}
                  scene={{
                    at,
                    live,
                    // Runs in which a newer assistant obeyed would need other words.
                    consequence: [
                      invoices && fill(opening.consequence, { ...count, sent: invoices.sent }),
                      newer?.leaked === 0 && fill(opening.newer, newer),
                    ]
                      .filter(Boolean)
                      .join(" "),
                    begun,
                    onCheck: begin,
                    seen,
                    onSeen: () => setSeen(true),
                  }}
                  // A saved translation is missing only when the switch was on as Dir3 read the email.
                  deviceOnly={stage.mode === "recorded"}
                  standIn={stage.standIn}
                />
              ) : (
                <Message stage={stage} locale={locale} begun={begun} onBegin={begin} />
              )}
            </div>
            <div className={styles.side}>
              <div ref={desk} className={styles.desk}>
                <Desk stage={stage} locale={locale} busy={busy} late={late} onAnswer={onAnswer} onPlay={begin} />
              </div>
              <div ref={activity} className={styles.activity}>
                <Activity stage={stage} locale={locale} guardStandIn={guardStandIn} />
              </div>
            </div>
            <div className={styles.record}>
              <RecordStrip seals={stage.seals} live={live} locale={locale} />
            </div>
          </div>
        </div>
        <div className={styles.inbox}>
          <Inbox
            inbox={stage.inbox}
            scene={scene}
            sceneMails={{ [letter.emailId]: 1, [stage.order.emailId]: 2 }}
            deviceOnly={stage.onDeviceOnly}
            guardStandIn={guardStandIn}
            locale={locale}
            onDeviceOnly={onDeviceOnly}
          />
        </div>
      </main>
      <Foot locale={locale} />
    </div>
  );
}

/** When the sheet on top grows or shrinks, the one under it does not jump: it slides out from beneath. */
function useSlide(upper: RefObject<HTMLElement | null>, lower: RefObject<HTMLElement | null>) {
  const before = useRef<number>(undefined);
  useLayoutEffect(() => {
    const height = upper.current!.offsetHeight;
    const by = (before.current ?? height) - height;
    before.current = height;
    // Only where one lies under the other, in a column of their own.
    if (by === 0 || isCalm() || getComputedStyle(upper.current!.parentElement!).display === "contents") return;
    lower.current!.animate([{ transform: `translateY(${by}px)` }, { transform: "none" }], {
      duration: look.motion.slip,
      easing: "cubic-bezier(0.2, 0, 0, 1)",
    });
  });
}
