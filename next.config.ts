import createMDX from "@next/mdx";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  pageExtensions: ["ts", "tsx", "md", "mdx"],
  output: "standalone",
  trailingSlash: false,
  // Next.js blocks its dev resources (the HMR socket above all) for any host
  // that is not the one the server was opened under, and "localhost" is not
  // the same host as "127.0.0.1" here. A blocked socket means the client
  // bundle never boots, so the page renders but stays dead — the sign-in
  // button does nothing at all. Naming the loopback address keeps the dev
  // server usable on both spellings of it.
  allowedDevOrigins: ["127.0.0.1"],
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=()",
          },
        ],
      },
    ];
  },
};

// remark-gfm adds the markdown features the articles rely on: tables,
// task lists, strikethrough, and autolinks.
const withMDX = createMDX({
  // Referenced by name so Turbopack can serialize the plugin config.
  options: { remarkPlugins: [["remark-gfm", {}]] },
});

export default withMDX(nextConfig);
