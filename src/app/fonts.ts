import { Fraunces } from "next/font/google";

/* The display face of the public pages: self-hosted by Next at build time, so visitors never call Google. */
export const serif = Fraunces({ subsets: ["latin"], variable: "--lp-serif", display: "swap", axes: ["opsz", "SOFT"] });
