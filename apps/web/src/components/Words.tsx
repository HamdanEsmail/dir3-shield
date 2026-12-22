import { writingOf } from "@/view/writing";
import styles from "./Words.module.css";

/** A number with hyphens, such as MP-7790. It stays in one piece; a line would break at its hyphen. */
const number = /((?:[A-Za-z0-9]{1,6}-){1,2}\d{1,8})/;

export const wholeNumbers = (text: string) =>
  text.split(number).map((part, i) =>
    i % 2 ? (
      <span key={i} className={styles.whole}>
        {part}
      </span>
    ) : (
      part
    ),
  );

/** What an outsider or the assistant wrote: drawn as text, in its own direction and language. */
export function Words({ text, as: Tag = "p", className }: { text: string; as?: "p" | "span"; className?: string }) {
  return (
    <Tag className={className} dir="auto" lang={writingOf(text)}>
      {wholeNumbers(text)}
    </Tag>
  );
}
