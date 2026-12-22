"use client";

import { useMutation } from "convex/react";
import { useEffect, useRef, useState } from "react";
import { useDeviceOnly, useSession, useView } from "@/live/useSession";
import { useShow } from "@/live/useShow";
import type { Locale } from "@/strings";
import type { Opening } from "@/view/types";
import { api } from "../../convex/_generated/api";
import { ControlRoom } from "./ControlRoom";
import { Notice } from "./Notice";

/** The control room with the server behind it. */
export function LiveRoom({
  locale,
  opening,
  standIn,
}: {
  locale: Locale;
  /** What is on the page before the server has answered. */
  opening: Opening;
  /** Whose saved answers were written by hand for testing. */
  standIn: { assistant: boolean; guard: boolean };
}) {
  const session = useSession();
  const { key, attempt, isBusy, play } = session;
  const { kept, broken } = useView(session);
  const stage = useShow(kept ?? null, isBusy("play"), opening);
  const questionId = stage.question?.id ?? null;

  const turnDeviceOnly = useDeviceOnly(session);
  const answer = useMutation(api.runs.answer);
  // The question that this page has answered, and whether that was too late. The server's word may come before the page
  // has taken the question away: until then it stays locked. What was said of it is not said of the next one.
  const [answered, setAnswered] = useState<{ questionId: string; late: boolean } | null>(null);
  if (answered && questionId && questionId !== answered.questionId) setAnswered(null);

  // A question that comes up gets the focus: that is where the keyboard is needed, and a screen reader reads it out. One
  // that the page has brought with it does not: there the visitor begins at the top.
  const before = useRef({ at: stage.at, questionId });
  useEffect(() => {
    const cameUp = questionId !== null && questionId !== before.current.questionId && before.current.at !== "unread";
    before.current = { at: stage.at, questionId };
    const typing = document.activeElement?.matches("textarea, input:not([type=checkbox], [type=radio])");
    // The control room sees to it that the question is in sight.
    if (cameUp && !typing) document.getElementById("question")?.focus({ preventScroll: true });
  }, [stage.at, questionId]);

  return (
    <ControlRoom
      // The server counts the guard's scores in. Here the page can tell the two apart.
      stage={{ ...stage, standIn: stage.mode === "recorded" && standIn.assistant }}
      locale={locale}
      guardStandIn={standIn.guard}
      notice={<Notice session={session} broken={broken} locale={locale} />}
      busy={isBusy("answer") || (answered !== null && answered.questionId === questionId)}
      late={answered !== null && answered.late}
      onPlay={() => play()}
      onAnswer={(questionId, said) => {
        if (!key) return;
        const send = async () => {
          const reply = await answer({ key, questionId, answer: said });
          setAnswered({ questionId, late: reply === "late" });
        };
        attempt(send, "answer");
      }}
      onDeviceOnly={turnDeviceOnly}
    />
  );
}
