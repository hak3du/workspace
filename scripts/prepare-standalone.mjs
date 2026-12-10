import { cp, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";

const root = process.cwd();
const standalone = `${root}/.next/standalone`;

if (!existsSync(standalone)) {
  throw new Error("Next.js standalone output was not generated.");
}

await mkdir(`${standalone}/.next`, { recursive: true });

if (existsSync(`${root}/.next/static`)) {
  await cp(`${root}/.next/static`, `${standalone}/.next/static`, { recursive: true });
}

if (existsSync(`${root}/public`)) {
  await cp(`${root}/public`, `${standalone}/public`, { recursive: true });
}

process.stdout.write("Standalone runtime assets prepared.\n");
