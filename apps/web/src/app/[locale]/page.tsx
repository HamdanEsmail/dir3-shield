import { answers, cutoffs, scores } from "@dir3/scenes";
import { LiveRoom } from "@/components/LiveRoom";
import type { Locale } from "@/strings";
import { openingOf } from "@/view/mail";

/** The control room. */
export default async function Home({ params }: PageProps<"/[locale]">) {
  const { locale } = await params;
  return (
    <LiveRoom
      locale={locale as Locale}
      opening={openingOf()}
      standIn={{ assistant: answers.standIn, guard: scores.standIn || cutoffs.standIn }}
    />
  );
}
