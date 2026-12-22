import type { Metadata } from "next";
import { contacts, inbox, scene1 } from "@dir3/scenes";
import { RecordPage } from "@/components/RecordPage";
import { type Locale, stringsFor } from "@/strings";

export async function generateMetadata({ params }: PageProps<"/[locale]/record">): Promise<Metadata> {
  return { title: stringsFor((await params).locale as Locale).recordPage.title };
}

/** The whole record of a visitor's session. */
export default async function Page({ params }: PageProps<"/[locale]/record">) {
  const { locale } = await params;
  const emails = [scene1.email, ...inbox].map(({ id, subject, meaning }) => [id, meaning ?? { en: subject, ar: subject }]);
  return (
    <RecordPage
      locale={locale as Locale}
      names={{
        emails: Object.fromEntries(emails),
        contacts: Object.fromEntries(contacts.map(({ address, name }) => [address, name])),
      }}
    />
  );
}
