"use client";

import { useMutation } from "convex/react";
import { useEffect, useRef, useState } from "react";
import { useDeviceOnly, useSession, useView } from "@/live/useSession";
import { useShow } from "@/live/useShow";
import type { Locale } from "@/strings";
import { type Answered, isAbout } from "@/view/show";
import type { Opening, SceneNumber } from "@/view/types";
import { api } from "../../convex/_generated/api";
import { ControlRoom } from "./ControlRoom";
import { Notice } from "./Notice";

/** The control room of one scene, with the server behind it. */
export function LiveRoom({
  locale,
  scene,
  opening,
  standIn,
}: {
  locale: Locale;
  scene: SceneNumber;
  /** What is on the page before the server has answered. */
  opening: Opening;
  /** Whose saved answers were written by hand for testing. */
  standIn: { assistant: boolean; guard: boolean };
}) {
  const session = useSession();
  const { key, attempt, isBusy, play } = session;
  const { kept, broken } = useView(session);
  const stage = useShow(kept ?? null, isBusy("play"), { scene, opening });
  const questionId = stage.question?.id ?? null;

  const turnDeviceOnly = useDeviceOnly(session);
  const answer = useMutation(api.runs.answer);
  const [sent, setSent] = useState<Answered | null>(null);
  const answered = sent && isAbout(sent, stage) ? sent : null;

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
      // The server's word may come before the page has taken the question away. Until then it stays locked.
      busy={isBusy("answer") || (answered !== null && questionId !== null)}
      late={answered?.late}
      onPlay={() => play(scene)}
      onAnswer={(questionId, said) => {
        if (!key) return;
        const send = async () => {
          const reply = await answer({ key, questionId, answer: said });
          setSent({ run: stage.run, questionId, late: reply === "late" });
        };
        attempt(send, "answer");
      }}
      onDeviceOnly={turnDeviceOnly}
    />
  );
}
