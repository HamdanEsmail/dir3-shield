import type { Metadata } from "next";
import { demoOffice } from "@dir3/connector/demo";
import { NOTHING_YET, serve } from "@dir3/connector/serve";
import type { Question } from "@dir3/connector/words";
import { scene2 } from "@dir3/scenes";
import { InClaude } from "@/components/InClaude";
import { type Locale, stringsFor } from "@/strings";
import { names } from "@/view/names";
import { headOf } from "../../head";

export async function generateMetadata({ params }: PageProps<"/[locale]/claude">): Promise<Metadata> {
  const locale = (await params).locale as Locale;
  return headOf(locale, "/claude", stringsFor(locale).claude.title);
}

/** The demo mailbox behind Dir3 for the visitor's own Claude, and what it does there. */
export default async function Page({ params }: PageProps<"/[locale]/claude">) {
  const locale = (await params).locale as Locale;
  return <InClaude locale={locale} names={names} example={await exampleIn(locale)} />;
}

/** The question about the second prompt, made by the code that asks it in the chat. */
async function exampleIn(language: Locale): Promise<Question> {
  const { note } = stringsFor(language).claude.sheet;
  const call = { name: "forward_email", input: { id: scene2.email.id, to: [scene2.to], note } };
  const { served } = serve(call, { office: await demoOffice(), past: NOTHING_YET, reply: null, now: 0, language, page: "" });
  if (served.kind !== "asks") throw new Error("Dir3 did not hold the example");
  return served.question;
}
