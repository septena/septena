import type { NextConfig } from "next";
import { PHASE_DEVELOPMENT_SERVER } from "next/constants";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";

// X-Septena-Version and the About page: "<version> (<build>)", the same as
// the Apple and Android apps. The version is the repo's VERSION file and the
// build is the git commit count, both read by vendor/factory/version.mjs
// (standards/versioning.md). "0.0.0 (0)" when git or the file is not there.
const version = (() => {
  try {
    // `next build` and `next dev` run in web/.
    const tool = resolve(process.cwd(), "../vendor/factory/version.mjs");
    const out = execFileSync(process.execPath, [tool, "--json"], { stdio: ["ignore", "pipe", "ignore"] }).toString();
    const { version: v, build } = JSON.parse(out) as { version: string; build: number };
    return `${v} (${build})`;
  } catch {
    return "0.0.0 (0)";
  }
})();

export default function nextConfig(phase: string): NextConfig {
  const isDev = phase === PHASE_DEVELOPMENT_SERVER;
  return {
    env: { NEXT_PUBLIC_SEPTENA_VERSION: version },
    ...(isDev
      ? {
          // Mirror Cloudflare Workers' `not_found_handling: "single-page-application"`
          // in `next dev` so refreshing any SPA URL (/today, /project/:id, …) works locally.
          async rewrites() {
            return [
              {
                source: "/:path((?!_next/|wasm/|.*\\..*).*)",
                destination: "/",
              },
            ];
          },
        }
      : { output: "export" }),
    images: {
      unoptimized: true,
    },
  };
}
