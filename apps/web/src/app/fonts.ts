import { IBM_Plex_Sans_Arabic, Markazi_Text, Reem_Kufi } from "next/font/google";

// Reem Kufi and Markazi Text are variable fonts: one file for all weights. Plex comes in the two that
// the pages use. Both scripts are on every page, so both are loaded ahead.
const reemKufi = Reem_Kufi({ subsets: ["arabic", "latin"], variable: "--font-reem-kufi" });
const plexSansArabic = IBM_Plex_Sans_Arabic({
  subsets: ["arabic", "latin"],
  weight: ["400", "600"],
  variable: "--font-plex-sans-arabic",
});
const markaziText = Markazi_Text({ subsets: ["arabic", "latin"], variable: "--font-markazi-text" });

/** For <html>: puts the three fonts into the variables that design/look.ts names. */
export const fonts = `${reemKufi.variable} ${plexSansArabic.variable} ${markaziText.variable}`;
