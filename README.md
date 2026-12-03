# gen-image-mcp

Give Claude Code an image generation tool in one command. A single-file, zero-dependency
MCP server (Node 18+) that calls any OpenAI-compatible `POST /images/generations`
endpoint, such as a LiteLLM proxy.

Claude Code can only exchange text with a model, so a chat model cannot hand back a picture.
This server adds one tool, `generate_image`. The picture is shown to the model, so it can
check the result, and it is saved to disk so you can open it.

## Install

```bash
claude mcp add gen-image --scope user \
  -e IMAGE_API_BASE=https://your-host/v1 \
  -e IMAGE_API_KEY=sk-your-key \
  -e IMAGE_MODEL=your-image-model \
  -- npx -y github:qinqiang2000/gen-image-mcp
```

Restart Claude Code, then ask: "draw an orange cat in a red scarf".
Check the connection with `/mcp`.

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
- `npx github:...` fetches the latest default branch. Pin a commit or tag to freeze it:
  `npx -y github:qinqiang2000/gen-image-mcp#v0.1.0`.
- Generation takes 10 to 30 seconds, and some prompts are declined by the model; the error
  text from the service is shown to you.

## License

MIT
