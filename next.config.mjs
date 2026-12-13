/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  transpilePackages: ['querywarden'],
  outputFileTracingIncludes: {
    '/api/**': ['./node_modules/sql.js/dist/sql-wasm.wasm'],
  },
};
export default nextConfig;
