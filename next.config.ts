import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["@react-pdf/renderer"],
  outputFileTracingIncludes: { "/api/mcp": ["./assets/fonts/*.ttf"] }, // résumé PDFs
};

export default nextConfig;
