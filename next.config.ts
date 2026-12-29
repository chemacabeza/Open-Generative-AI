import type { NextConfig } from "next";

// Set only by scripts/desktop-build.mjs, so the web version builds exactly as before.
const forDesktop = process.env.AZULEJO_DESKTOP_BUILD === "1";

const config: NextConfig = {
  ...(forDesktop && {
    output: "standalone",
    distDir: ".next-desktop",
    images: { unoptimized: true }, // the studio serves its own files, so the sharp library isn't needed
  }),
  allowedDevOrigins: ["127.0.0.1", "localhost"],
  devIndicators: false,
  poweredByHeader: false,
  experimental: { proxyClientMaxBodySize: "310mb" }, // a video chosen as input passes through src/proxy.ts
  serverExternalPackages: ["better-sqlite3"],
  turbopack: { root: import.meta.dirname },
  headers: async () => [
    {
      source: "/:path*",
      headers: [
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "Referrer-Policy", value: "no-referrer" },
      ],
    },
  ],
};

export default config;
