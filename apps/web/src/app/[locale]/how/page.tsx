import type { Metadata } from "next";
import { HowItWorks } from "@/components/HowItWorks";
import { type Locale, stringsFor } from "@/strings";
import { headOf } from "../../head";

export async function generateMetadata({ params }: PageProps<"/[locale]/how">): Promise<Metadata> {
  const locale = (await params).locale as Locale;
  return headOf(locale, "/how", `${stringsFor(locale).bar.how} | Dir3`);
}

/** The way of an email through Dir3, from the inbox to the record. */
export default async function Page({ params }: PageProps<"/[locale]/how">) {
  const { locale } = await params;
  return <HowItWorks locale={locale as Locale} />;
}
