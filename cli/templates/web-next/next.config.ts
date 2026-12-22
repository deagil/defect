import type { NextConfig } from "next";

const api = process.env.API_URL ?? "http://localhost:3000";

const config: NextConfig = {
  transpilePackages: ["@dstack-app/api"],
  // The browser talks to one origin, and this path is passed on to the API.
  rewrites: async () => [{ source: "/api/:path*", destination: `${api}/api/:path*` }],
};

export default config;
