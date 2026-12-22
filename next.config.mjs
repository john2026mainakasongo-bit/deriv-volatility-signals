/** @type {import("next").NextConfig} */
const nextConfig = {
  serverExternalPackages: ["ws"],
  async rewrites() {
    return [{ source: "/", destination: "/index.html" }];
  },
};

export default nextConfig;
