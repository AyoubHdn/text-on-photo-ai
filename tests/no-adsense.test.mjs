import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import assert from "node:assert/strict";

const root = join(fileURLToPath(new URL("..", import.meta.url)), "src");
const forbidden = /adsbygoogle|googlesyndication|AdSenseUnit|NEXT_PUBLIC_ADSENSE|ca-pub-/i;

/**
 * @param {string} dir
 * @returns {Promise<string[]>}
 */
async function sourceFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...(await sourceFiles(path)));
    else files.push(path);
  }
  return files;
}

test("src contains no Google AdSense runtime markers", async () => {
  const matches = [];
  for (const file of await sourceFiles(root)) {
    const content = await readFile(file, "utf8");
    if (forbidden.test(content)) matches.push(relative(process.cwd(), file));
  }
  assert.deepEqual(matches, []);
});
