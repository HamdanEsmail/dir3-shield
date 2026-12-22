"use client";

import { ControlRoom } from "@/components/ControlRoom";
import type { Locale } from "@/strings";
import { boards } from "@/view/boards";

const nothing = () => {};

/** One board as a still picture: its buttons do nothing. */
export function Board({ name, locale }: { name: keyof typeof boards; locale: Locale }) {
  return <ControlRoom stage={boards[name]} locale={locale} onPlay={nothing} onAnswer={nothing} onDeviceOnly={nothing} />;
}
