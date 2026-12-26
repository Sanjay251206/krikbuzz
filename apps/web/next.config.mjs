/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  devIndicators: false,
  transpilePackages: ["@krikbuzz/schema", "@krikbuzz/rules"],
};

export default nextConfig;
