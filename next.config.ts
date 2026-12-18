import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  // The sidebar footer (theme switch) sits bottom-left.
  devIndicators: { position: "bottom-right" },
  partialPrefetching: true,
  headers() {
    return [
      {
        // Excalidraw adds a `window` unload listener; Chromium now disallows unload by default and logs a
        // permissions-policy violation for it. Allowing it keeps the console clean (we save on pagehide).
        source: "/:path*",
        headers: [{ key: "Permissions-Policy", value: "unload=(self)" }],
      },
    ];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
