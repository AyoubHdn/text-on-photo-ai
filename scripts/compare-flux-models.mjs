#!/usr/bin/env node
// @ts-nocheck
// Compare black-forest-labs/flux-schnell (old provider behind the "flux-schnell"
// option) with black-forest-labs/flux-2-klein-4b (new provider) on real style prompts.
//
// Usage (PowerShell):  $env:REPLICATE_API_TOKEN = "<token>"; node --experimental-strip-types scripts/compare-flux-models.mjs
// Usage (bash):        REPLICATE_API_TOKEN=<token> node --experimental-strip-types scripts/compare-flux-models.mjs
// Optional:            --name "Sarah"   (default: Amira)
//
// Calls Replicate directly with the token from the shell only. No DB access, no credits.
// Images are written to ./tmp/model-compare/ (gitignored). 4 prompts x 2 ratios x 2 models = 16 images.
// Expected Replicate cost: 8 x $0.003 (schnell) + 8 x ~$0.001 (klein, 1 MP) = about $0.032.

import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { stylesData } from "../src/data/stylesData.ts";

const token = process.env.REPLICATE_API_TOKEN;
if (!token) {
  console.error("REPLICATE_API_TOKEN is not set in this shell.");
  process.exit(1);
}

const nameArgIndex = process.argv.indexOf("--name");
const NAME = nameArgIndex > -1 ? process.argv[nameArgIndex + 1] : "Amira";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT_DIR = path.join(ROOT, "tmp", "model-compare");

// Four real prompts from the name-art styles, spread across visual families.
const PICKS = [
  ["Themes", "Cute", 0],
  ["Artistic", "Vintage", 0],
  ["Design", "Graffiti", 0],
  ["Other", "Landscapes", 0],
];
const ASPECT_RATIOS = ["1:1", "9:16"];

// Public Replicate prices read from the model pages on 2026-12-17.
const MODELS = {
  schnell: {
    path: "black-forest-labs/flux-schnell",
    // Same input the app sent before this change (one image per call here).
    input: (prompt, aspectRatio) => ({
      prompt,
      go_fast: false,
      megapixels: "1",
      num_outputs: 1,
      aspect_ratio: aspectRatio,
      output_format: "webp",
      output_quality: 80,
      num_inference_steps: 4,
    }),
    costPerImage: () => 0.003, // $3 per 1,000 output images
  },
  klein: {
    path: "black-forest-labs/flux-2-klein-4b",
    // Same input the app sends after this change.
    input: (prompt, aspectRatio) => ({
      prompt,
      go_fast: false,
      output_megapixels: "1",
      aspect_ratio: aspectRatio,
      output_format: "webp",
      output_quality: 80,
    }),
    costPerImage: (megapixels) => megapixels / 1000, // $1 per 1,000 output megapixels
  },
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function replicate(url, init = {}) {
  const response = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...(init.headers ?? {}),
    },
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(`Replicate ${response.status}: ${body.detail ?? body.title ?? "request failed"}`);
  }
  return body;
}

async function runPrediction(modelPath, input) {
  let prediction = await replicate(`https://api.replicate.com/v1/models/${modelPath}/predictions`, {
    method: "POST",
    headers: { Prefer: "wait=60" },
    body: JSON.stringify({ input }),
  });
  while (!["succeeded", "failed", "canceled"].includes(prediction.status)) {
    await sleep(1000);
    prediction = await replicate(prediction.urls.get);
  }
  if (prediction.status !== "succeeded") {
    throw new Error(`${modelPath} prediction ${prediction.id} ${prediction.status}: ${prediction.error ?? ""}`);
  }
  const output = Array.isArray(prediction.output) ? prediction.output : [prediction.output];
  return { prediction, urls: output.filter(Boolean).map(String) };
}

function webpSize(bytes) {
  // Reads width/height from a WebP header (VP8, VP8L or VP8X). Returns null if unknown.
  const b = Buffer.from(bytes);
  if (b.toString("ascii", 0, 4) !== "RIFF" || b.toString("ascii", 8, 12) !== "WEBP") return null;
  const chunk = b.toString("ascii", 12, 16);
  if (chunk === "VP8X") return { width: 1 + b.readUIntLE(24, 3), height: 1 + b.readUIntLE(27, 3) };
  if (chunk === "VP8 ") return { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff };
  if (chunk === "VP8L") {
    const bits = b.readUInt32LE(21);
    return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
  }
  return null;
}

const prompts = PICKS.map(([category, subcategory, index]) => {
  const style = stylesData[category]?.[subcategory]?.[index];
  if (!style) throw new Error(`Missing style ${category}/${subcategory}/${index}`);
  return {
    slug: `${category}-${subcategory}-${index}`.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
    prompt: style.basePrompt.replace(/'Text'/gi, NAME),
  };
});

await mkdir(OUT_DIR, { recursive: true });
const rows = [];
const totals = { schnell: { seconds: 0, cost: 0, images: 0 }, klein: { seconds: 0, cost: 0, images: 0 } };

for (const { slug, prompt } of prompts) {
  for (const aspectRatio of ASPECT_RATIOS) {
    for (const [key, model] of Object.entries(MODELS)) {
      const started = Date.now();
      try {
        const { prediction, urls } = await runPrediction(model.path, model.input(prompt, aspectRatio));
        const wallSeconds = (Date.now() - started) / 1000;
        const predictSeconds = prediction.metrics?.predict_time ?? null;
        for (const [i, url] of urls.entries()) {
          const bytes = new Uint8Array(await (await fetch(url)).arrayBuffer());
          const size = webpSize(bytes);
          const megapixels = size ? (size.width * size.height) / 1_000_000 : 1;
          const cost = model.costPerImage(megapixels);
          const file = `${slug}_${aspectRatio.replace(":", "x")}_${key}${urls.length > 1 ? `_${i}` : ""}.webp`;
          await writeFile(path.join(OUT_DIR, file), bytes);
          totals[key].seconds += wallSeconds;
          totals[key].cost += cost;
          totals[key].images += 1;
          rows.push({
            style: slug,
            ratio: aspectRatio,
            model: key,
            size: size ? `${size.width}x${size.height}` : "?",
            wall_s: wallSeconds.toFixed(2),
            predict_s: predictSeconds === null ? "?" : predictSeconds.toFixed(2),
            cost_usd: cost.toFixed(4),
            file,
          });
        }
      } catch (error) {
        rows.push({ style: slug, ratio: aspectRatio, model: key, size: "-", wall_s: "-", predict_s: "-", cost_usd: "-", file: `ERROR: ${error.message}` });
      }
      console.log(`done ${slug} ${aspectRatio} ${key}`);
    }
  }
}

console.table(rows);
for (const [key, total] of Object.entries(totals)) {
  if (!total.images) continue;
  console.log(
    `${key.padEnd(8)} images=${total.images} avg_wall_s=${(total.seconds / total.images).toFixed(2)} est_cost_usd=${total.cost.toFixed(4)} (${(total.cost / total.images).toFixed(4)}/image)`,
  );
}
console.log(`Images saved to ${OUT_DIR}`);
