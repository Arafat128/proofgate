/** @type {import('next').NextConfig} */
export default {
  reactStrictMode: true,
  // The Primus SDK is browser-only; it is imported dynamically inside click handlers.
  serverExternalPackages: ["@primuslabs/zktls-js-sdk"],
};
