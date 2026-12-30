# gen-image-mcp

Generate images and videos from Claude Code. A single-file, zero-dependency
MCP server (Node 18+) that calls any OpenAI-compatible `POST /images/generations`
endpoint, such as a LiteLLM proxy.

Claude Code can only exchange text with a model, so a chat model cannot hand back a picture.
This server includes `generate_image`, supporting both **text-to-image** (`prompt`) and
**image-to-image editing / translation** (`prompt` + optional `input_images` local file paths,
sent as inline base64 `image` / `images` in `POST /images/generations`). The picture is shown to
the model, so it can check the result, and it is saved to disk so you can open it.

## Install

Tell Claude Code (CLI or desktop app):

> Install or update the image and video tools from https://github.com/qinqiang2000/gen-image-mcp, following its INSTALL.md.

- **Standard CLI / standard Claude Desktop** (where `ANTHROPIC_BASE_URL` and `ANTHROPIC_AUTH_TOKEN` / `ANTHROPIC_API_KEY` are in the process environment): no key needed — it reuses the gateway address and key Claude Code already uses. Restart Claude Code, then ask: "draw an orange cat in a red scarf".
- **Hosted-auth Desktop**: the host may not pass credentials to child processes. Follow [INSTALL.md](INSTALL.md) for credential handling and managed-client restrictions.

For a manual install or upgrade, follow [the pinned download and verification steps](INSTALL.md). Existing registrations do not need to be added again. Previously downloaded files are not updated automatically.

## Configuration

| Variable | Required | Default | Meaning |
|---|---|---|---|
| `IMAGE_API_BASE` | no | `ANTHROPIC_BASE_URL` + `/v1` | Base URL ending in `/v1`, without `/images/generations`. Ignored default when Claude Code talks to api.anthropic.com |
| `IMAGE_API_KEY` | no | `ANTHROPIC_AUTH_TOKEN`, else `ANTHROPIC_API_KEY` | Bearer key (`OPENAI_API_KEY` is also read first). Required when the host manages auth without exporting a token env var |
| `IMAGE_MODEL` | no | `gemini-image-gm` | Model name sent in the request |
| `IMAGE_OUTPUT_DIR` | no | `~/gen-image` | Where pictures are saved |
| `IMAGE_INLINE` | no | `1` | `0` returns only the file path, not the picture |
| `IMAGE_TIMEOUT_SECONDS` | no | `150` | Give up after this long |

## Video (requires a gateway with native Gemini video access)

`generate_video` submits a text prompt and optionally an `image_path` chosen by the user (absolute path, PNG/JPEG/WebP/GIF, ≤10 MiB). Use `aspect_ratio: "16:9"` for landscape (default) or `"9:16"` for portrait. The tool uploads the reference to the same configured service. It never reads an image unless that argument is supplied.

If still rendering, call `get_video` with the returned `video_id`; do not generate a second time. The gateway allows one active job per user, even across linked keys. Results are saved as MP4 under `~/gen-video` or `VIDEO_OUTPUT_DIR`. Resume promptly: files expire after one hour and jobs do not survive a gateway restart. Image access does not automatically grant video access. No additional key or public download URL is needed.

## Notes

- The key is read from the environment of the process that Claude Code starts, and is only
  sent to `IMAGE_API_BASE`. Nothing else is contacted.
- In Claude Desktop builds launched with `strictPluginOnlyCustomization: ["mcp"]` (e.g. 3P enterprise/gateway builds), user-level MCP servers in `~/.claude.json` are not loaded into the Code tab. In those builds, either install a user-global Skill under `~/.claude/skills/gen-image/` (which works across all directories) or invoke `~/.claude/mcp/gen-image-mcp.mjs` over stdio with `IMAGE_API_KEY`.
- Needs an endpoint that returns `b64_json`. Endpoints that only return URLs are not supported.
- The `curl` URL points at the `main` branch. Replace `main` with a tag or commit to freeze a version.
- Generation takes 10 to 30 seconds, and some prompts are declined by the model; the error
  text from the service is shown to you.

## License

MIT
