import type { NextConfig } from "next";

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  {
    key: "Content-Security-Policy",
    value: "frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self';",
  },
];

const nextConfig: NextConfig = {
  distDir: process.env.JLPT_NEXT_DIST_DIR || ".next",
  poweredByHeader: false,
  reactStrictMode: true,
  async headers() {
    return [
      {
        source: "/:path*",
        headers: securityHeaders,
      },
    ];
  },
  ...(process.env.LOCAL_DEMO_SUPABASE_PROXY === "true"
    ? { experimental: { proxyClientMaxBodySize: "110mb" } }
    : {}),
  async rewrites() {
    if (process.env.LOCAL_DEMO_SUPABASE_PROXY !== "true") return [];

    const upstream = process.env.SUPABASE_PROXY_TARGET?.trim() || "http://host.docker.internal:54321";
    const target = new URL(upstream);
    if (target.protocol !== "http:" && target.protocol !== "https:") {
      throw new Error("SUPABASE_PROXY_TARGET must use HTTP or HTTPS.");
    }

    return [{
      source: "/supabase/:path*",
      destination: `${target.origin}/:path*`,
    }];
  },
};

export default nextConfig;
