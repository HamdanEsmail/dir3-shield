"use client";

import { useId } from "react";
import { useReady } from "@/live/useReady";
import { type Locale, stringsFor } from "@/strings";
import styles from "./Cover.module.css";
import { Paper } from "./Paper";
import { Stamp } from "./Stamp";

/** The empty desk: what this is, a way to begin, and what the three stamps mean. */
export function Cover({ locale, onPlay }: { locale: Locale; onPlay(scene: 1): void }) {
  const s = stringsFor(locale);
  const title = useId();
  const ready = useReady();
  return (
    <Paper aria-labelledby={title} data-testid="cover">
      <div className={styles.cover}>
        <h2 id={title}>{s.idle.title}</h2>
        <p>{s.idle.text}</p>
        <button type="button" disabled={!ready} onClick={() => onPlay(1)}>
          {s.idle.play}
        </button>
        <h3>{s.idle.stamps}</h3>
        <ul>
          {(["cleared", "held", "stopped"] as const).map((state) => (
            <li key={state}>
              <Stamp state={state} />
              <p>{s.idle[state]}</p>
            </li>
          ))}
        </ul>
      </div>
    </Paper>
  );
}
