#!/usr/bin/env node
// gen-image-mcp: a zero-dependency MCP server (stdio) with one tool, generate_image.
// It calls any OpenAI-compatible POST {IMAGE_API_BASE}/images/generations endpoint
// (LiteLLM, a gateway, or OpenAI itself) and supports optional reference images
// (input_images) for image-to-image editing / translation.

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { randomBytes } from "node:crypto";

const VERSION = "0.2.0";
const SUPPORTED_PROTOCOLS = ["2025-06-18", "2025-03-26", "2024-11-05"];
const MAX_INPUT_IMAGES = 4;
const MAX_INPUT_IMAGE_BYTES = 10 * 1024 * 1024;

// Zero-config: Claude Code already talks to a gateway (LiteLLM), so its own
// ANTHROPIC_BASE_URL / key are reused unless IMAGE_* variables override them.
function fromClaudeBase() {
  const raw = (process.env.ANTHROPIC_BASE_URL || "").replace(/\/+$/, "");
  if (!raw) return "";
  let host;
  try {
    host = new URL(raw).hostname;
  } catch {
    return "";
  }
  if (host === "api.anthropic.com") return ""; // The real Anthropic API has no images endpoint.
  return raw.endsWith("/v1") ? raw : `${raw}/v1`;
}

const config = {
  base: (process.env.IMAGE_API_BASE || fromClaudeBase()).replace(/\/+$/, ""),
  key:
    process.env.IMAGE_API_KEY ||
    process.env.OPENAI_API_KEY ||
    process.env.ANTHROPIC_AUTH_TOKEN ||
    process.env.ANTHROPIC_API_KEY ||
    "",
  model: process.env.IMAGE_MODEL || "gemini-image-gm",
  outDir: process.env.IMAGE_OUTPUT_DIR || join(homedir(), "gen-image"),
  inline: !["0", "false", "no"].includes((process.env.IMAGE_INLINE || "1").toLowerCase()),
  timeoutMs: Number(process.env.IMAGE_TIMEOUT_SECONDS || 150) * 1000,
};

const TOOL = {
  name: "generate_image",
  description:
    "Generate or edit one image and save it to disk. " +
    "Pass prompt alone for text-to-image, or include input_images (local file paths) for image-to-image editing / translation. " +
    "Returns the picture and the file path. Takes 10-30 seconds.",
  inputSchema: {
    type: "object",
    properties: {
      prompt: { type: "string", description: "What the image should show, or how to edit the input image(s)." },
      input_images: {
        type: "array",
        items: { type: "string" },
        maxItems: MAX_INPUT_IMAGES,
        description: "Optional local file paths to reference image(s) (PNG, JPEG, WebP, or GIF) for image-to-image editing.",
      },
    },
    required: ["prompt"],
    additionalProperties: false,
  },
};

function log(message) {
  process.stderr.write(`[gen-image-mcp] ${message}\n`);
}

function send(message) {
  process.stdout.write(JSON.stringify(message) + "\n");
}

function sniff(bytes) {
  if (bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50) return ["image/png", "png"];
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8) return ["image/jpeg", "jpg"];
  if (bytes.length > 12 && bytes.toString("latin1", 8, 12) === "WEBP") return ["image/webp", "webp"];
  if (bytes.length > 6 && bytes.toString("latin1", 0, 3) === "GIF") return ["image/gif", "gif"];
  return null;
}

function failure(text) {
  return { isError: true, content: [{ type: "text", text }] };
}

async function encodeInputImages(paths) {
  if (paths === undefined || paths === null) return [];
  if (!Array.isArray(paths)) throw new Error("input_images must be an array of local file paths.");
  if (paths.length > MAX_INPUT_IMAGES) {
    throw new Error(`At most ${MAX_INPUT_IMAGES} input_images are supported.`);
  }
  const encoded = [];
  for (const rawPath of paths) {
    if (typeof rawPath !== "string" || !rawPath.trim()) {
      throw new Error("Each entry in input_images must be a non-empty file path.");
    }
    const bytes = await readFile(rawPath.trim());
    if (bytes.length > MAX_INPUT_IMAGE_BYTES) {
      throw new Error(`Input image "${rawPath}" exceeds 10 MiB.`);
    }
    const kind = sniff(bytes);
    if (!kind) {
      throw new Error(`Input image "${rawPath}" is not a valid PNG, JPEG, WebP, or GIF image.`);
    }
    encoded.push(`data:${kind[0]};base64,${bytes.toString("base64")}`);
  }
  return encoded;
}

async function generate(args) {
  if (!config.base)
    return failure("No image service address. Claude Code has no custom gateway configured (ANTHROPIC_BASE_URL), so IMAGE_API_BASE must be set to e.g. https://host/v1. Tell the user; do not guess.");
  if (!config.key)
    return failure("No API key found (IMAGE_API_KEY, ANTHROPIC_AUTH_TOKEN or ANTHROPIC_API_KEY). Tell the user to set IMAGE_API_KEY; do not guess a key.");
  const prompt = args?.prompt;
  if (typeof prompt !== "string" || !prompt.trim()) return failure("prompt must be a non-empty string.");

  let dataUris = [];
  try {
    dataUris = await encodeInputImages(args?.input_images);
  } catch (error) {
    return failure(`Invalid input_images: ${error?.message || error}`);
  }

  const body = { prompt, n: 1, response_format: "b64_json", model: config.model };
  if (dataUris.length === 1) {
    body.image = dataUris[0];
  } else if (dataUris.length > 1) {
    body.images = dataUris;
  }

  let response;
  try {
    response = await fetch(`${config.base}/images/generations`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${config.key}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(config.timeoutMs),
    });
  } catch (error) {
    const reason = error?.name === "TimeoutError" ? `no answer within ${config.timeoutMs / 1000}s` : error?.cause?.code || error?.message || "network error";
    return failure(`Could not reach the image service (${reason}).`);
  }

  const raw = await response.text();
  let parsed = null;
  try {
    parsed = JSON.parse(raw);
  } catch {
    // Not JSON; handled below.
  }
  if (response.status === 401 || response.status === 403 || response.status === 404) {
    return failure(
      `The image service answered HTTP ${response.status}. Your key may not be allowed to use the image model "${config.model}", or the model is not enabled on ${config.base}. Ask whoever runs the gateway to enable it.`,
    );
  }
  if (!response.ok) {
    const detail = parsed?.error?.message || parsed?.detail || raw.slice(0, 300);
    return failure(`The image service answered HTTP ${response.status}: ${detail}`);
  }
  const b64 = parsed?.data?.[0]?.b64_json;
  if (typeof b64 !== "string" || !b64) return failure("The image service returned no image data.");

  const bytes = Buffer.from(b64, "base64");
  const kind = sniff(bytes);
  if (!kind) return failure("The image service returned data that is not a PNG, JPEG, WebP or GIF image.");
  const [mimeType, extension] = kind;

  let location = "";
  try {
    await mkdir(config.outDir, { recursive: true });
    const now = new Date();
    const pad = (value) => String(value).padStart(2, "0");
    const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
    location = join(config.outDir, `image-${stamp}-${randomBytes(3).toString("hex")}.${extension}`);
    await writeFile(location, bytes);
  } catch (error) {
    log(`could not save the image: ${error?.message}`);
    location = "";
  }

  const content = [];
  if (config.inline) content.push({ type: "image", data: bytes.toString("base64"), mimeType });
  content.push({
    type: "text",
    text: location
      ? `Image saved to ${location} (${mimeType}, ${bytes.length} bytes).`
      : `Image generated (${mimeType}, ${bytes.length} bytes), but it could not be saved to ${config.outDir}.`,
  });
  return { content };
}

async function handle(message) {
  const { id, method, params } = message;
  const isRequest = id !== undefined && id !== null;
  if (!method) return;
  try {
    switch (method) {
      case "initialize": {
        const asked = params?.protocolVersion;
        send({
          jsonrpc: "2.0",
          id,
          result: {
            protocolVersion: SUPPORTED_PROTOCOLS.includes(asked) ? asked : SUPPORTED_PROTOCOLS[0],
            capabilities: { tools: {} },
            serverInfo: { name: "gen-image-mcp", version: VERSION },
          },
        });
        return;
      }
      case "ping":
        if (isRequest) send({ jsonrpc: "2.0", id, result: {} });
        return;
      case "tools/list":
        send({ jsonrpc: "2.0", id, result: { tools: [TOOL] } });
        return;
      case "tools/call": {
        if (params?.name !== TOOL.name) {
          send({ jsonrpc: "2.0", id, error: { code: -32602, message: `Unknown tool: ${params?.name}` } });
          return;
        }
        send({ jsonrpc: "2.0", id, result: await generate(params?.arguments) });
        return;
      }
      default:
        if (isRequest) send({ jsonrpc: "2.0", id, error: { code: -32601, message: `Method not found: ${method}` } });
    }
  } catch (error) {
    log(`internal error in ${method}: ${error?.stack || error}`);
    if (isRequest) send({ jsonrpc: "2.0", id, error: { code: -32603, message: "Internal error" } });
  }
}

const lines = createInterface({ input: process.stdin });
const pending = new Set();
lines.on("line", (line) => {
  if (!line.trim()) return;
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
    return;
  }
  const task = handle(message).finally(() => pending.delete(task));
  pending.add(task);
});
// Finish in-flight calls (a generation takes seconds) before exiting when stdin closes.
// No process.exit: stdout to a pipe is asynchronous and exiting early truncates a large image reply.
lines.on("close", () => Promise.allSettled([...pending]));
