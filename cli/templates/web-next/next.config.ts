import type { NextConfig } from "next";

// People only ever open the web app's address. These paths are passed on to the server behind it: the
// API and signing in, MCP with its sign-in pages, and the API reference.
const server = process.env.API_URL ?? "http://localhost:3001";
const passedOn = ["/api/:path*", "/mcp", "/oauth/:path*", "/.well-known/:path*", "/docs", "/openapi.json"];

const config: NextConfig = {
  transpilePackages: ["@dstack-app/server"],
  rewrites: async () => passedOn.map((path) => ({ source: path, destination: `${server}${path}` })),
};

export default config;
