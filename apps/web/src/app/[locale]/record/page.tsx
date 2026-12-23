import type { Metadata } from "next";
import { RecordPage } from "@/components/RecordPage";
import { type Locale, stringsFor } from "@/strings";
import { names } from "@/view/names";
import { headOf } from "../../head";

export async function generateMetadata({ params }: PageProps<"/[locale]/record">): Promise<Metadata> {
  const locale = (await params).locale as Locale;
  return headOf(locale, "/record", stringsFor(locale).recordPage.title);
}

/** The whole record of a visitor's session. */
export default async function Page({ params }: PageProps<"/[locale]/record">) {
  const { locale } = await params;
  return <RecordPage locale={locale as Locale} names={names} />;
}
