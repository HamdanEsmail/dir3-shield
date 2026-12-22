"use client";

import { useRef, useState } from "react";
import { ControlRoom } from "@/components/ControlRoom";
import type { Locale } from "@/strings";
import { boards } from "@/view/boards";

type Name = keyof typeof boards;

/** The scene as the live page will play it: moment and how long it stays. */
const scene: [Name, number][] = [["checking", 1400], ["stopped", 2600], ["waiting", 0]];

/** Shows one board. Its buttons work, so the scene can be watched without a server. */
export function Board({ start, locale }: { start: Name; locale: Locale }) {
  const [name, setName] = useState(start);
  const [deviceOnly, setDeviceOnly] = useState(boards[start].onDeviceOnly);

  // Playing again takes the place of a scene that is still running.
  const later = useRef<ReturnType<typeof setTimeout>>(undefined);
  const play = (step = 0) => {
    clearTimeout(later.current);
    const next = scene[step];
    if (!next) return;
    setName(next[0]);
    if (next[1]) later.current = setTimeout(() => play(step + 1), next[1]);
  };

  return (
    <ControlRoom
      view={{ ...boards[name], onDeviceOnly: deviceOnly }}
      locale={locale}
      onPlay={() => play()}
      onAnswer={(_, answer) => setName(answer === "yes" ? "sent" : "not_sent")}
      onDeviceOnly={setDeviceOnly}
    />
  );
}
