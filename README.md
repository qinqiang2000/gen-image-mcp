# gen-image-mcp

Give Claude Code an image generation tool in one command. A single-file, zero-dependency
MCP server (Node 18+) that calls any OpenAI-compatible `POST /images/generations`
endpoint, such as a LiteLLM proxy.

Claude Code can only exchange text with a model, so a chat model cannot hand back a picture.
This server adds one tool, `generate_image`, supporting both **text-to-image** (`prompt`) and
**image-to-image editing / translation** (`prompt` + optional `input_images` local file paths,
sent as inline base64 `image` / `images` in `POST /images/generations`). The picture is shown to
the model, so it can check the result, and it is saved to disk so you can open it.

## Install

Tell Claude Code (CLI or desktop app):

> Install the image tool from https://github.com/qinqiang2000/gen-image-mcp, following its INSTALL.md.

- **Standard CLI / standard Claude Desktop** (where `ANTHROPIC_BASE_URL` and `ANTHROPIC_AUTH_TOKEN` / `ANTHROPIC_API_KEY` are in the process environment): no key needed — it reuses the gateway address and key Claude Code already uses. Restart Claude Code, then ask: "draw an orange cat in a red scarf".
- **Hosted-auth Claude Desktop (e.g. 3P / gateway-managed builds)** or a separate image service: the host does not pass its auth token into child MCP server processes, and custom user MCP servers in `~/.claude.json` may be blocked by `strictPluginOnlyCustomization`. Pass `-e IMAGE_API_KEY=sk-...` (and `-e IMAGE_API_BASE=...` if needed) during setup, or store the key in macOS Keychain and invoke the script directly.

Manual install (CLI / standard Desktop):

```bash
mkdir -p ~/.claude/mcp && curl -fsSL https://raw.githubusercontent.com/qinqiang2000/gen-image-mcp/main/index.mjs -o ~/.claude/mcp/gen-image-mcp.mjs \
&& claude mcp add gen-image --scope user -- node ~/.claude/mcp/gen-image-mcp.mjs
```

To update, run the `curl` part again. Why not `npx github:...`? Its first run fetches the repository,
which took about 30 seconds in testing, the same as Claude Code's MCP connection timeout.

Using a different image service (or a hosted-auth Desktop build where the token is not in env)? Add
`-e IMAGE_API_BASE=https://host/v1 -e IMAGE_API_KEY=sk-... -e IMAGE_MODEL=...` to the `claude mcp add` command.

## Configuration

| Variable | Required | Default | Meaning |
|---|---|---|---|
| `IMAGE_API_BASE` | no | `ANTHROPIC_BASE_URL` + `/v1` | Base URL ending in `/v1`, without `/images/generations`. Ignored default when Claude Code talks to api.anthropic.com |
| `IMAGE_API_KEY` | no | `ANTHROPIC_AUTH_TOKEN`, else `ANTHROPIC_API_KEY` | Bearer key (`OPENAI_API_KEY` is also read first). Required when the host manages auth without exporting a token env var |
| `IMAGE_MODEL` | no | `gemini-image-gm` | Model name sent in the request |
| `IMAGE_OUTPUT_DIR` | no | `~/gen-image` | Where pictures are saved |
| `IMAGE_INLINE` | no | `1` | `0` returns only the file path, not the picture |
| `IMAGE_TIMEOUT_SECONDS` | no | `150` | Give up after this long |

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
