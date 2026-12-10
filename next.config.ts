import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  // Production builds must fail when the application has TypeScript errors.
  // Hiding these errors can ship broken routes and unsafe assumptions.
  typescript: {
    ignoreBuildErrors: false,
  },
  reactStrictMode: true,
};

export default nextConfig;
