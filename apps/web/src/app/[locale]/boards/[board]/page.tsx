import { notFound } from "next/navigation";
import type { Locale } from "@/strings";
import { boards } from "@/view/boards";
import { Board } from "./board";

export const dynamicParams = true;

/** One moment of the control room with fixed data, for looking at and for the browser tests. */
export default async function BoardPage({ params }: PageProps<"/[locale]/boards/[board]">) {
  const { locale, board } = await params;
  if (process.env.DIR3_BOARDS !== "1" || !Object.hasOwn(boards, board)) notFound();
  return <Board name={board as keyof typeof boards} locale={locale as Locale} />;
}
