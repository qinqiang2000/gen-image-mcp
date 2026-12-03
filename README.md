# gen-image-mcp

Give Claude Code an image generation tool in one command. A single-file, zero-dependency
MCP server (Node 18+) that calls any OpenAI-compatible `POST /images/generations`
endpoint, such as a LiteLLM proxy.

Claude Code can only exchange text with a model, so a chat model cannot hand back a picture.
This server adds one tool, `generate_image`. The picture is shown to the model, so it can
check the result, and it is saved to disk so you can open it.

## Install

One command. It downloads the single file, then registers it with Claude Code:

```bash
mkdir -p ~/.claude/mcp && curl -fsSL https://raw.githubusercontent.com/qinqiang2000/gen-image-mcp/main/index.mjs -o ~/.claude/mcp/gen-image-mcp.mjs \
&& claude mcp add gen-image --scope user \
  -e IMAGE_API_BASE=https://your-host/v1 \
  -e IMAGE_API_KEY=sk-your-key \
  -e IMAGE_MODEL=your-image-model \
  -- node ~/.claude/mcp/gen-image-mcp.mjs
```

Restart Claude Code, then ask: "draw an orange cat in a red scarf". Check the connection with `/mcp`.
To update, run the `curl` part again.

Why not `npx github:...`? The first run fetches the repository, which can take about 30 seconds,
the same as Claude Code's MCP connection timeout. Downloading the file once avoids that.

## Configuration

| Variable | Required | Default | Meaning |
|---|---|---|---|
| `IMAGE_API_BASE` | yes | | Base URL ending in `/v1`, without `/images/generations` |
| `IMAGE_API_KEY` | yes | | Bearer key (`OPENAI_API_KEY` is also read) |
| `IMAGE_MODEL` | no | endpoint default | Model name sent in the request |
| `IMAGE_OUTPUT_DIR` | no | `~/gen-image` | Where pictures are saved |
| `IMAGE_INLINE` | no | `1` | `0` returns only the file path, not the picture |
| `IMAGE_TIMEOUT_SECONDS` | no | `150` | Give up after this long |

## Notes

- The key is read from the environment of the process that Claude Code starts, and is only
  sent to `IMAGE_API_BASE`. Nothing else is contacted.
- Needs an endpoint that returns `b64_json`. Endpoints that only return URLs are not supported.
- The `curl` URL points at the `main` branch. Replace `main` with a tag or commit to freeze a version.
- Generation takes 10 to 30 seconds, and some prompts are declined by the model; the error
  text from the service is shown to you.

## License

MIT
