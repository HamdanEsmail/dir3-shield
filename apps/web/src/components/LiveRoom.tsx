"use client";

import { useMutation } from "convex/react";
import { useEffect, useRef, useState } from "react";
import { useSession, useView } from "@/live/useSession";
import type { Locale } from "@/strings";
import type { ControlRoomView, InboxItem } from "@/view/types";
import { api } from "../../convex/_generated/api";
import { ControlRoom } from "./ControlRoom";
import { Notice } from "./Notice";

/** What is on the page before the server has answered: the emails, which nobody has called clear yet. */
const unanswered = (inbox: InboxItem[]): ControlRoomView => ({
  phase: "idle",
  scene: null,
  mode: null,
  standIn: false,
  notice: null,
  failure: null,
  onDeviceOnly: false,
  inbox,
  letter: null,
  steps: [],
  question: null,
  seals: [],
});

/** The control room with the server behind it. */
export function LiveRoom({
  locale,
  inbox,
  standIn,
}: {
  locale: Locale;
  inbox: InboxItem[];
  /** Whose saved answers were written by hand for testing. */
  standIn: { assistant: boolean; guard: boolean };
}) {
  const session = useSession();
  const { key, attempt, isBusy, play } = session;
  const { kept, broken } = useView(session);
  const view = kept ?? unanswered(inbox);
  const questionId = view.question?.id ?? null;

  const answer = useMutation(api.runs.answer);
  const [late, setLate] = useState(false);
  // It was said of the question before this one.
  if (late && questionId) setLate(false);

  // The switch moves under the finger, not when the server has heard of it.
  const setDeviceOnly = useMutation(api.sessions.deviceOnly).withOptimisticUpdate((store, { key, on }) => {
    const now = store.getQuery(api.sessions.view, { key });
    if (now) store.setQuery(api.sessions.view, { key }, { ...now, onDeviceOnly: on });
  });

  // A question that opens gets the focus: that is where the keyboard is needed, and a screen reader reads it out.
  const before = useRef<string | null>(undefined);
  useEffect(() => {
    if (!kept) return;
    const opened = before.current !== undefined && questionId !== null && questionId !== before.current;
    before.current = questionId;
    const typing = document.activeElement?.matches("textarea, input:not([type=checkbox], [type=radio])");
    if (opened && !typing) document.getElementById("question")?.focus();
  }, [kept, questionId]);

  return (
    <ControlRoom
      // `view.standIn` counts the guard's scores in. Here the page can tell the two apart.
      view={{ ...view, standIn: view.mode === "recorded" && standIn.assistant }}
      locale={locale}
      guardStandIn={standIn.guard}
      notice={<Notice session={session} broken={broken} locale={locale} />}
      busy={isBusy("answer")}
      late={late}
      onPlay={() => play()}
      onAnswer={(questionId, said) => {
        if (!key) return;
        attempt(async () => setLate((await answer({ key, questionId, answer: said })) === "late"), "answer");
      }}
      onDeviceOnly={(on) => {
        if (key) attempt(async () => void (await setDeviceOnly({ key, on })));
      }}
    />
  );
}
