import type { Locale } from "@/strings";
import { Room } from "./room";

/** Scene 1: the order that an email hides. */
export default async function Home({ params }: PageProps<"/[locale]">) {
  const { locale } = await params;
  return <Room locale={locale as Locale} scene={1} />;
}
