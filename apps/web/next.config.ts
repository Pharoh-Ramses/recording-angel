import type { NextConfig } from "next";

const config: NextConfig = {
  devIndicators: false,
  output: process.env.NEXT_STANDALONE === "true" ? "standalone" : undefined,
  allowedDevOrigins: process.env.WEB_ORIGIN ? [new URL(process.env.WEB_ORIGIN).hostname] : [],
  transpilePackages: ["@angel/protocol"],
};

export default config;
