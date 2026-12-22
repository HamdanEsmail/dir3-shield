"use client";

import type { ReactNode } from "react";
import { type Locale, stringsFor } from "@/strings";
import type { ControlRoomView } from "@/view/types";
import { Activity } from "./Activity";
import styles from "./ControlRoom.module.css";
import { Cover } from "./Cover";
import { Desk } from "./Desk";
import { Inbox } from "./Inbox";
import { Letter } from "./Letter";
import { RecordStrip } from "./RecordStrip";
import { TopBar } from "./TopBar";

/**
 * The whole screen, drawn from one view. The source has the order of a phone: the owner's question
 * before everything else, then the letter, what the assistant did, the record and the inbox.
 */
export function ControlRoom({
  view,
  locale,
  guardStandIn = view.standIn,
  notice,
  busy,
  late,
  onPlay,
  onAnswer,
  onDeviceOnly,
}: {
  view: ControlRoomView;
  locale: Locale;
  /** Whether the small guard's saved scores were written by hand, as `view.standIn` tells it of the whole run. */
  guardStandIn?: boolean;
  /** Stands under the top bar when something did not go through. */
  notice?: ReactNode;
  /** Whether an answer is on its way, and whether the last one came too late. */
  busy?: boolean;
  late?: boolean;
  onPlay(scene: 1): void;
  onAnswer(questionId: string, answer: "yes" | "no"): void;
  onDeviceOnly(on: boolean): void;
}) {
  const { letter, seals, steps } = view;
  const checked = steps.find(({ kind }) => kind === "email_stopped" || kind === "email_cleared");

  return (
    <div className={styles.room}>
      <TopBar locale={locale} scene={view.scene} onPlay={onPlay} />
      {notice}
      <main className={styles.main}>
        <h1 className="unseen">{stringsFor(locale).page.room}</h1>
        <div className={styles.wide}>
          <div className={styles.desk}>
            <Desk view={view} locale={locale} busy={busy} late={late} onAnswer={onAnswer} onPlay={onPlay} />
          </div>
          <div className={styles.letter}>
            {letter ? (
              <Letter
                key={letter.emailId}
                letter={letter}
                locale={locale}
                checkedAt={checked?.at}
                // A saved translation is missing only when the switch was on as the gate read the email.
                deviceOnly={view.mode === "recorded"}
                standIn={view.standIn}
                guardStandIn={guardStandIn}
              />
            ) : (
              <Cover locale={locale} onPlay={onPlay} />
            )}
          </div>
          <div className={styles.activity}>
            <Activity view={view} locale={locale} guardStandIn={guardStandIn} />
          </div>
          <div className={styles.record}>
            <RecordStrip seals={seals} locale={locale} />
          </div>
        </div>
        <div className={styles.inbox}>
          <Inbox
            inbox={view.inbox}
            openId={letter?.emailId ?? null}
            deviceOnly={view.onDeviceOnly}
            locale={locale}
            onDeviceOnly={onDeviceOnly}
          />
        </div>
      </main>
    </div>
  );
}
