import { answers, cutoffs, inbox, scores } from "@dir3/scenes";
import { LiveRoom } from "@/components/LiveRoom";
import type { Locale } from "@/strings";

/** The control room. */
export default async function Home({ params }: PageProps<"/[locale]">) {
  const { locale } = await params;
  return (
    <LiveRoom
      locale={locale as Locale}
      inbox={inbox.map(({ id: emailId, from, receivedAt, subject, meaning }) => ({
        emailId,
        receivedAt,
        from: from.name,
        subject,
        meaning,
        state: "checking",
      }))}
      standIn={{ assistant: answers.standIn, guard: scores.standIn || cutoffs.standIn }}
    />
  );
}
