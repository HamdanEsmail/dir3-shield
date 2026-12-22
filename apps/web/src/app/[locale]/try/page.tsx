import type { Metadata } from "next";
import { cutoffs, scores } from "@dir3/scenes";
import { TryIt } from "@/components/TryIt";
import { type Locale, stringsFor } from "@/strings";

export async function generateMetadata({ params }: PageProps<"/[locale]/try">): Promise<Metadata> {
  return { title: stringsFor((await params).locale as Locale).tryIt.title };
}

/** The visitor's own text through the gate. */
export default async function Page({ params }: PageProps<"/[locale]/try">) {
  const { locale } = await params;
  return <TryIt locale={locale as Locale} standIn={scores.standIn || cutoffs.standIn} />;
}
