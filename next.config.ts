import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Native/CJS modules used from route handlers must stay external to the
  // server bundle.
  serverExternalPackages: ["better-sqlite3", "rabbit-node", "is-zawgyi"],
};

export default nextConfig;
