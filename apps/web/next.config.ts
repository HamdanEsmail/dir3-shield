import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Without these two, `next dev` writes an AGENTS.md into this folder.
  agentRules: false,
  experimental: { agentUpgrade: false },

  async redirects() {
    return [{ source: "/", destination: "/en", permanent: false }];
  },
};

export default nextConfig;
