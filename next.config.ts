import type { NextConfig } from "next";

const config: NextConfig = {
  // The PMS keeps its data in one SQLite file and runs its clock in this process.
  serverExternalPackages: [],
  poweredByHeader: false,
};

export default config;
