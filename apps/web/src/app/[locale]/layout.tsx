import type { Metadata } from "next";
import { IBM_Plex_Sans_Arabic, Markazi_Text, Reem_Kufi } from "next/font/google";
import { notFound } from "next/navigation";
import { cssVariables, look } from "@/design/look";
import { stringsFor } from "@/strings";
import "./base.css";

// Reem Kufi and Markazi Text are variable fonts: one file for all weights. Plex comes in the two that
// the page uses. Both scripts are on every page, so both are loaded ahead.
const reemKufi = Reem_Kufi({ subsets: ["arabic", "latin"], variable: "--font-reem-kufi" });
const plexSansArabic = IBM_Plex_Sans_Arabic({
  subsets: ["arabic", "latin"],
  weight: ["400", "600"],
  variable: "--font-plex-sans-arabic",
});
const markaziText = Markazi_Text({ subsets: ["arabic", "latin"], variable: "--font-markazi-text" });

export async function generateMetadata({ params }: LayoutProps<"/[locale]">): Promise<Metadata> {
  const { locale } = await params;
  const { title, description } = stringsFor(locale === "ar" ? "ar" : "en").page;
  return { title, description };
}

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
      style={cssVariables(look)}
    >
      <body>{children}</body>
    </html>
  );
}
