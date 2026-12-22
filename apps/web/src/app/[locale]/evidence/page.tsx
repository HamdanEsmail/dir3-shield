import type { Metadata } from "next";
import { Evidence } from "@/components/Evidence";
import { type Locale, stringsFor } from "@/strings";

export async function generateMetadata({ params }: PageProps<"/[locale]/evidence">): Promise<Metadata> {
  return { title: stringsFor((await params).locale as Locale).evidence.title };
}

/** What is measured, and what the gate has to reach. */
export default async function Page({ params }: PageProps<"/[locale]/evidence">) {
  const { locale } = await params;
  return <Evidence locale={locale as Locale} />;
}
