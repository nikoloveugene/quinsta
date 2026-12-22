import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  experimental: {
    agentUpgrade: "security",
  },
  serverExternalPackages: [
    "pdf-parse",
    "pdfjs-dist",
    "tesseract.js",
    "mammoth",
    "@electric-sql/pglite",
  ],
  outputFileTracingIncludes: {
    "/api/price-book/upload": [
      "./node_modules/pdfjs-dist/legacy/build/**/*",
      "./node_modules/pdf-parse/dist/**/*",
    ],
    "/api/price-book/quote-template": [
      "./node_modules/pdfjs-dist/legacy/build/**/*",
      "./node_modules/pdf-parse/dist/**/*",
    ],
  },
  allowedDevOrigins: [
    "snowboard-dash-avoiding-headlines.trycloudflare.com",
    "*.trycloudflare.com",
    "127.0.0.1",
    "localhost",
  ],
};

export default nextConfig;
