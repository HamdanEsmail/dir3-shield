import type { Metadata, Viewport } from "next";
import { IBM_Plex_Sans_Arabic, Markazi_Text, Reem_Kufi } from "next/font/google";
import { notFound } from "next/navigation";
import { cssVariables, look } from "@/design/look";
import { LiveProvider } from "@/live/provider";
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

// The sign in the browser's tab: the shape of the Stopped stamp, in ink. Red stays with the stamps.
const { frame, sign } = look.mark.stopped;
const icon = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"><path fill="${look.colour.ink}" d="${frame}"/><path stroke="${look.colour.paper}" stroke-width="2.6" d="${sign}"/></svg>`;

export const viewport: Viewport = { themeColor: look.colour.paper };

export async function generateMetadata({ params }: LayoutProps<"/[locale]">): Promise<Metadata> {
  const { locale } = await params;
  const { title, description } = stringsFor(locale === "ar" ? "ar" : "en").page;
  return { title, description, icons: `data:image/svg+xml,${encodeURIComponent(icon)}` };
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
      <body>
        <LiveProvider>{children}</LiveProvider>
      </body>
    </html>
  );
}
