import { inPieces, writingOf } from "@/view/writing";
import styles from "./Words.module.css";

export const wholeNumbers = (text: string) =>
  inPieces(text).map((piece, i) =>
    i % 2 ? (
      <span key={i} className={styles.whole}>
        {piece}
      </span>
    ) : (
      piece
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
