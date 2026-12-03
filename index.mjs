#!/usr/bin/env node
// gen-image-mcp: a zero-dependency MCP server (stdio) with one tool, generate_image.
// It calls any OpenAI-compatible POST {IMAGE_API_BASE}/images/generations endpoint
// (LiteLLM, a gateway, or OpenAI itself) and returns the picture to the model and
// the path of the saved file to the user.

import { mkdir, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { randomBytes } from "node:crypto";

const VERSION = "0.1.0";
const SUPPORTED_PROTOCOLS = ["2025-06-18", "2025-03-26", "2024-11-05"];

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
    "Generate one image from a text description and save it to disk. " +
    "Returns the picture and the file path. Takes 10-30 seconds. " +
    "Describe subject, style and composition in the prompt.",
  inputSchema: {
    type: "object",
    properties: { prompt: { type: "string", description: "What the image should show." } },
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

async function generate(prompt) {
  if (!config.base)
    return failure("No image service address. Claude Code has no custom gateway configured (ANTHROPIC_BASE_URL), so IMAGE_API_BASE must be set to e.g. https://host/v1. Tell the user; do not guess.");
  if (!config.key)
    return failure("No API key found (IMAGE_API_KEY, ANTHROPIC_AUTH_TOKEN or ANTHROPIC_API_KEY). Tell the user to set IMAGE_API_KEY; do not guess a key.");
  if (typeof prompt !== "string" || !prompt.trim()) return failure("prompt must be a non-empty string.");

  const body = { prompt, n: 1, response_format: "b64_json", model: config.model };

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
        send({ jsonrpc: "2.0", id, result: await generate(params?.arguments?.prompt) });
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
