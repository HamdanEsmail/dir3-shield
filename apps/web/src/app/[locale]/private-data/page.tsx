import type { Metadata } from "next";
import { type Locale, stringsFor } from "@/strings";
import { headOf } from "../../head";
import { Room } from "../room";

export async function generateMetadata({ params }: PageProps<"/[locale]/private-data">): Promise<Metadata> {
  const locale = (await params).locale as Locale;
  return headOf(locale, "/private-data", `${stringsFor(locale).bar.scene[1]} | Dir3`);
}

/** Scene 2: the private data that would go along with a message. */
export default async function PrivateData({ params }: PageProps<"/[locale]/private-data">) {
  const { locale } = await params;
  return <Room locale={locale as Locale} scene={2} />;
}
