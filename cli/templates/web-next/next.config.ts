import type { NextConfig } from "next";

const api = process.env.API_URL ?? "http://localhost:3000";

const config: NextConfig = {
  transpilePackages: ["@dstack-app/api"],
  // The browser talks to one origin, and these paths are passed on to the API.
  rewrites: async () => [
    { source: "/actions/:path*", destination: `${api}/actions/:path*` },
    { source: "/api/auth/:path*", destination: `${api}/api/auth/:path*` },
  ],
};

export default config;
