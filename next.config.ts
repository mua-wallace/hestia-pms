import type { NextConfig } from "next";

const config: NextConfig = {
  // The data lives in the PMS's own Supabase project; this process runs the clock and the webhook worker.
  poweredByHeader: false,
  turbopack: { root: process.cwd() },
  // Security headers on every page and API answer. HSTS only matters on https (hosted).
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
    ];
  },
};

export default config;
