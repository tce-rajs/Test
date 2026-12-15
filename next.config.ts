import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  allowedDevOrigins: [
    "172.18.2.142",
    "172.18.3.140",
    "127.0.0.1",
    "*.trycloudflare.com",
    "*.loca.lt",
  ],
  serverExternalPackages: ["node:sqlite", "firebase-admin"],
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
