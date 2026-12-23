import type { Metadata } from "next";
import { Evidence } from "@/components/Evidence";
import { type Locale, stringsFor } from "@/strings";
import { olderView } from "@/view/without";
import { headOf } from "../../head";

export async function generateMetadata({ params }: PageProps<"/[locale]/evidence">): Promise<Metadata> {
  const locale = (await params).locale as Locale;
  return headOf(locale, "/evidence", stringsFor(locale).evidence.title);
}

/** What is measured, and what the gate has to reach. */
export default async function Page({ params }: PageProps<"/[locale]/evidence">) {
  const { locale } = await params;
  return <Evidence locale={locale as Locale} older={olderView()} />;
}
