"use client";

import { useId } from "react";
import { useReady } from "@/live/useReady";
import { type Locale, stringsFor } from "@/strings";
import styles from "./DeviceOnly.module.css";

/** The switch that keeps Claude out of every check. */
export function DeviceOnly({
  on,
  disabled = false,
  locale,
  onChange,
}: {
  on: boolean;
  disabled?: boolean;
  locale: Locale;
  onChange(on: boolean): void;
}) {
  const s = stringsFor(locale).inbox;
  const note = useId();
  const ready = useReady();
  return (
    <>
      <label className={styles.label}>
        <input
          type="checkbox"
          role="switch"
          checked={on}
          disabled={disabled || !ready}
          aria-describedby={note}
          onChange={(event) => onChange(event.target.checked)}
        />
        {s.deviceOnly}
      </label>
      <p id={note} className={styles.note}>
        {s.deviceOnlyNote}
      </p>
    </>
  );
}
