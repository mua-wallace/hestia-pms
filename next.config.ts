import type { NextConfig } from "next";

const config: NextConfig = {
  // The data lives in the PMS's own Supabase project; this process runs the clock and the webhook worker.
  poweredByHeader: false,
  turbopack: { root: process.cwd() },
};

export default config;
