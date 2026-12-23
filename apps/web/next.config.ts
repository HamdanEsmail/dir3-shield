import type { NextConfig } from "next";

/** The one server that the pages talk to. */
const { origin } = URL.parse(process.env.NEXT_PUBLIC_CONVEX_URL ?? "") ?? {};
const server = origin ? ` ${origin} ${origin.replace("http", "ws")}` : "";

/**
 * What the pages may load and whom they may talk to. This is the second line: before it, no text of an email ever
 * becomes markup. The pages are static, so Next's own inline scripts cannot carry a nonce.
 */
const policy = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  `connect-src 'self'${server}`,
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

const nextConfig: NextConfig = {
  // Without this and `agentUpgrade`, `next dev` writes an AGENTS.md into this folder.
  agentRules: false,
  experimental: {
    agentUpgrade: false,
    // The page for an address that leads nowhere is app/global-not-found.tsx.
    globalNotFound: true,
  },

  async redirects() {
    return [
      { source: "/", destination: "/en", permanent: false },
      { source: "/:page(private-data|how|try|evidence|record|claude)", destination: "/en/:page", permanent: false },
    ];
  },

  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Content-Security-Policy", value: policy },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "no-referrer" },
        ],
      },
    ];
  },
};

export default nextConfig;
