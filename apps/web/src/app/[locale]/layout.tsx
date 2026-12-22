import type { Metadata } from "next";
import { IBM_Plex_Sans_Arabic, Markazi_Text, Reem_Kufi } from "next/font/google";
import { notFound } from "next/navigation";

const reemKufi = Reem_Kufi({
  subsets: ["arabic", "latin"],
  variable: "--font-reem-kufi",
});
const plexSansArabic = IBM_Plex_Sans_Arabic({
  subsets: ["arabic", "latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-plex-sans-arabic",
});
const markaziText = Markazi_Text({
  subsets: ["arabic", "latin"],
  variable: "--font-markazi-text",
});

export const metadata: Metadata = { title: "Dir3 درع" };

export function generateStaticParams() {
  return [{ locale: "en" }, { locale: "ar" }];
}

export default async function LocaleLayout({ children, params }: LayoutProps<"/[locale]">) {
  const { locale } = await params;
  if (locale !== "en" && locale !== "ar") notFound();

  return (
    <html
      lang={locale}
      dir={locale === "ar" ? "rtl" : "ltr"}
      className={`${reemKufi.variable} ${plexSansArabic.variable} ${markaziText.variable}`}
    >
      <body>{children}</body>
    </html>
  );
}
