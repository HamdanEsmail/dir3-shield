import type { Metadata } from "next";
import { TryIt } from "@/components/TryIt";
import { type Locale, stringsFor } from "@/strings";
import { headOf } from "../../head";

export async function generateMetadata({ params }: PageProps<"/[locale]/try">): Promise<Metadata> {
  const locale = (await params).locale as Locale;
  return headOf(locale, "/try", stringsFor(locale).tryIt.title);
}

/** The visitor's own text through the gate. */
export default async function Page({ params }: PageProps<"/[locale]/try">) {
  const { locale } = await params;
  return <TryIt locale={locale as Locale} />;
}
