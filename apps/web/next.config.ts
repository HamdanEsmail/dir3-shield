import type { NextConfig } from "next";

/** The backend on this machine, when the build is made for it. The deployed one is on convex.cloud. */
const { origin = "", hostname = "" } = URL.parse(process.env.NEXT_PUBLIC_CONVEX_URL ?? "") ?? {};
const backend = hostname.endsWith(".convex.cloud") ? "" : ` ${origin} ${origin.replace("http", "ws")}`;

/**
 * What the pages may load and whom they may talk to. They are static, so Next's own inline scripts cannot carry a
 * nonce. No text of an email ever becomes markup; if one did, it could still load nothing and send nothing anywhere.
 */
const policy = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  `connect-src 'self' https://*.convex.cloud wss://*.convex.cloud${origin && backend}`,
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

const nextConfig: NextConfig = {
  // Without these two, `next dev` writes an AGENTS.md into this folder.
  agentRules: false,
  experimental: { agentUpgrade: false },

  async redirects() {
    return [{ source: "/", destination: "/en", permanent: false }];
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
