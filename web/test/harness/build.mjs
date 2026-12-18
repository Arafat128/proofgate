import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const WEB = process.env.PG_WEB ?? join(HERE, "..", "..");
const require = createRequire(join(WEB, "..", "package.json"));
const { build } = require("esbuild");
const M = join(HERE, "mocks");
const entry = process.argv[2], out = process.argv[3];
await build({
  entryPoints: [entry], outfile: out, bundle: true, format: "esm", platform: "node", jsx: "automatic",
  alias: { "@": WEB + "/src", "next/navigation": M + "/navigation.mjs", "next/link": M + "/link.mjs", "wagmi": M + "/wagmi.mjs", "wagmi/chains": M + "/wagmi-chains.mjs" },
  external: ["react", "react-dom", "react-dom/client", "react/jsx-runtime"],
  logLevel: "error",
});
