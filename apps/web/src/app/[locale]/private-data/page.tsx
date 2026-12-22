import type { Metadata } from "next";
import { type Locale, stringsFor } from "@/strings";
import { Room } from "../room";

export async function generateMetadata({ params }: PageProps<"/[locale]/private-data">): Promise<Metadata> {
  return { title: stringsFor((await params).locale as Locale).bar.scene[1] };
}

/** Scene 2: the private data that would go along with a message. */
export default async function PrivateData({ params }: PageProps<"/[locale]/private-data">) {
  const { locale } = await params;
  return <Room locale={locale as Locale} scene={2} />;
}
