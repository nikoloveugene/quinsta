import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  experimental: {
    agentUpgrade: "security",
  },
  serverExternalPackages: [
    "pdf-parse",
    "tesseract.js",
    "mammoth",
    "@electric-sql/pglite",
  ],
  allowedDevOrigins: [
    "snowboard-dash-avoiding-headlines.trycloudflare.com",
    "*.trycloudflare.com",
    "127.0.0.1",
    "localhost",
  ],
};

export default nextConfig;
