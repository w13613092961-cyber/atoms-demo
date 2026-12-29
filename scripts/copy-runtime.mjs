import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const outDir = path.join(root, "public", "runtime");
fs.mkdirSync(outDir, { recursive: true });

const copies = [
  {
    src: path.join(root, "node_modules", "react", "umd", "react.production.min.js"),
    dst: path.join(outDir, "react.production.min.js"),
  },
  {
    src: path.join(root, "node_modules", "react-dom", "umd", "react-dom.production.min.js"),
    dst: path.join(outDir, "react-dom.production.min.js"),
  },
  {
    src: path.join(root, "node_modules", "@babel", "standalone", "babel.min.js"),
    dst: path.join(outDir, "babel.min.js"),
  },
];

for (const { src, dst } of copies) {
  if (!fs.existsSync(src)) {
    throw new Error(`Missing runtime asset: ${src}. Did you run pnpm install?`);
  }
  fs.copyFileSync(src, dst);
}

console.log("[copy-runtime] Copied React 18 UMD, ReactDOM 18 UMD, and Babel Standalone into public/runtime/");
