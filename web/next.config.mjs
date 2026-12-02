/** @type {import('next').NextConfig} */
export default {
  reactStrictMode: true,
  // The Primus SDK is browser-only; it is imported dynamically inside click handlers.
  serverExternalPackages: ["@primuslabs/zktls-js-sdk"],
  async headers() {
    const csp = [
      "default-src 'self'",
      "base-uri 'self'",
      "frame-ancestors 'none'",
      "object-src 'none'",
      "form-action 'self'",
      "img-src 'self' data: https:",
      "style-src 'self' 'unsafe-inline'",
      // Next.js, the theme boot script, and wallet/extension injects still need inline/eval in this app.
      "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
      process.env.NODE_ENV === "development"
        ? "connect-src 'self' http://127.0.0.1:8787 http://localhost:8787 https: wss:"
        : "connect-src 'self' https: wss:",
      "font-src 'self'",
      "worker-src 'self' blob:",
    ].join("; ");
    const headers = [
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "X-Frame-Options", value: "DENY" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
      { key: "Content-Security-Policy", value: csp },
    ];
    return [{ source: "/:path*", headers }];
  },
};
