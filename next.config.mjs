import { initOpenNextCloudflareForDev } from "@opennextjs/cloudflare";

if (process.env.NODE_ENV === "development") {
  await initOpenNextCloudflareForDev({
    remoteBindings: false,
    configPath: process.env.DEJAVU_DEV_CONFIG,
    ...(process.env.DEJAVU_TEST_DB ? { persist: { path: process.env.DEJAVU_TEST_DB } } : {}),
  });
}

/** @type {import("next").NextConfig} */
export default {
  output: "standalone",
  ...(process.env.DEJAVU_TEST_DB ? { distDir: ".next-e2e" } : {}),
  poweredByHeader: false,
  devIndicators: false,
  async redirects() {
    return [
      { source: "/carta.pdf", destination: "/carta", permanent: true },
      { source: "/nosotros", destination: "/contacto", permanent: true },
    ];
  },
};
