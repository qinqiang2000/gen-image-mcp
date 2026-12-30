#!/usr/bin/env node
// gen-image-mcp: a zero-dependency MCP server (stdio) for image editing and resumable video generation.
// It calls any OpenAI-compatible POST {IMAGE_API_BASE}/images/generations endpoint
// (LiteLLM, a gateway, or OpenAI itself) and supports optional reference images
// (input_images) for image-to-image editing / translation.

import { mkdir, open, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { createInterface } from "node:readline";
import { randomBytes } from "node:crypto";

const VERSION = "0.3.0";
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

const VIDEO_TOOLS = [
  {
    name: "generate_video",
    description: "Submit ONE Gemini video. Use 9:16 for portrait/phone or 16:9 for landscape. " +
      "If pending, call get_video with the returned video_id, never resubmit. Only send a reference photo explicitly chosen by the user.",
    inputSchema: { type: "object", properties: {
      prompt: { type: "string", minLength: 1, maxLength: 4000 },
      aspect_ratio: { type: "string", enum: ["16:9", "9:16"], default: "16:9" },
      image_path: { type: "string", description: "Optional absolute path to the user's chosen reference image." },
    }, required: ["prompt"], additionalProperties: false },
  },
  {
    name: "get_video",
    description: "Resume an existing Gemini video job, wait briefly, and save the finished MP4. Never generates another video.",
    inputSchema: { type: "object", properties: {
      video_id: { type: "string", pattern: "^video_[0-9a-f]{32}$" },
    }, required: ["video_id"], additionalProperties: false },
  },
];
const videoId = /^video_[0-9a-f]{32}$/;
const videoHeaders = { authorization: `Bearer ${config.key}`, "x-video-model": "gemini-video-gm" };
const textResult = text => ({ content: [{ type: "text", text }] });

async function reference(path) {
  if (typeof path !== "string" || !isAbsolute(path)) return null;
  const file = await open(path, "r");
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size > 10 * 1024 * 1024) return null;
    const bytes = await file.readFile();
    const kind = sniff(bytes);
    return kind ? `data:${kind[0]};base64,${bytes.toString("base64")}` : null;
  } finally { await file.close(); }
}

async function saveVideo(id) {
  const res = await fetch(`${config.base}/videos/${id}/content`, {
    headers: videoHeaders, redirect: "error", signal: AbortSignal.timeout(30000),
  });
  if (res.status !== 200 || res.headers.get("content-type")?.split(";")[0] !== "video/mp4")
    throw new Error("not a video");
  const chunks = [];
  let n = 0;
  for await (const chunk of res.body) {
    n += chunk.length;
    if (n > 64 * 1024 * 1024) throw new Error("video too large");
    chunks.push(chunk);
  }
  const bytes = Buffer.concat(chunks);
  if (bytes.toString("ascii", 4, 8) !== "ftyp") throw new Error("invalid MP4");
  const dir = process.env.VIDEO_OUTPUT_DIR || join(homedir(), "gen-video");
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const location = join(dir, `${id}-${randomBytes(3).toString("hex")}.mp4`);
  await writeFile(location, bytes, { flag: "wx", mode: 0o600 });
  return location;
}

async function videoCall(name, args = {}) {
  if (!config.base || !config.key) return failure("Configure IMAGE_API_BASE and IMAGE_API_KEY for the video gateway.");
  const submit = name === "generate_video";
  let id = submit ? undefined : args.video_id;
  if (!submit && (typeof id !== "string" || !videoId.test(id))) return failure("Invalid video_id.");
  let body;
  if (submit) {
    const { prompt, aspect_ratio = "16:9", image_path } = args;
    if (typeof prompt !== "string" || !prompt.trim() || !["16:9", "9:16"].includes(aspect_ratio))
      return failure("Provide a prompt and choose 16:9 or 9:16.");
    body = { model: "gemini-video-gm", prompt, aspect_ratio };
    if (image_path !== undefined) {
      body.image = await reference(image_path).catch(() => null);
      if (!body.image) return failure("Choose a readable PNG, JPEG, GIF or WebP image (up to 10 MiB). Nothing submitted.");
    }
  }
  const deadline = Date.now() + 21000;
  try {
    for (;;) {
      const res = await fetch(`${config.base}/videos${id ? `/${id}` : ""}`, {
        method: id ? "GET" : "POST", redirect: "error", signal: AbortSignal.timeout(9000),
        headers: id ? videoHeaders : { ...videoHeaders, "content-type": "application/json", "idempotency-key": randomBytes(16).toString("hex") },
        body: id ? undefined : JSON.stringify(body),
      });
      const job = await res.json();
      if (res.status === 429 && videoId.test(job?.error?.video_id))
        return failure(`One video is already running. No new job was started. Resume get_video with video_id=${job.error.video_id}.`);
      if (!res.ok) return failure(`Video service HTTP ${res.status}. ` + (id ? `Only retry get_video with video_id=${id}.` :
        res.status === 429 ? "Video slots are busy. Try later." : "Check video access. Do not automatically resubmit."));
      if (typeof job.id !== "string" || !videoId.test(job.id) || (id && id !== job.id)) throw new Error("invalid job");
      id = job.id;
      if (job.status === "completed") return textResult(`Video saved to ${await saveVideo(id)} (${job.size}, MP4).`);
      if (job.status === "failed") {
        const reason = { video_quota_exhausted: "Video quota exhausted. Wait for reset.",
          video_refused: "Video generation declined.", video_busy: "No available paid video slot. Try later.",
          video_timeout: "Timed out. Upstream status unknown.", aspect_ratio_mismatch: "Generated dimensions did not match the requested orientation." };
        return failure(`${reason[job.error?.code] || "Video generation failed."} Do not automatically submit again.`);
      }
      if (!["queued", "in_progress"].includes(job.status)) throw new Error("unknown status");
      const delay = Math.max(5, Number(res.headers.get("retry-after")) || 10) * 1000;
      if (Date.now() + delay > deadline) return textResult(`Video pending. Continue with get_video, video_id=${id}. Do not submit again.`);
      await new Promise(resolve => setTimeout(resolve, delay));
    }
  } catch {
    return failure(id ? `Video check or download interrupted. Retry get_video with video_id=${id}.` :
      "Video submission status unknown. Do not automatically submit again.");
  }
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
        send({ jsonrpc: "2.0", id, result: { tools: [TOOL, ...VIDEO_TOOLS] } });
        return;
      case "tools/call": {
        if (VIDEO_TOOLS.some(tool => tool.name === params?.name)) {
          send({ jsonrpc: "2.0", id, result: await videoCall(params.name, params.arguments) });
          return;
        }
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
