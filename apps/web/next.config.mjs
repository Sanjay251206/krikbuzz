/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  transpilePackages: ["@krikbuzz/schema", "@krikbuzz/rules"],
};

export default nextConfig;
