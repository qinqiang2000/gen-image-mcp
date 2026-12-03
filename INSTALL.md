# Install instructions for an AI agent

You are Claude Code (CLI or desktop app). The user asked you to install the image
generation tool from this repository. Do these steps yourself, in order. Ask the user
only if a step says so.

1. Download the server file. Run:

   ```bash
   mkdir -p ~/.claude/mcp && curl -fsSL https://raw.githubusercontent.com/qinqiang2000/gen-image-mcp/main/index.mjs -o ~/.claude/mcp/gen-image-mcp.mjs
   ```

2. Check Node.js 18 or newer: `node --version`. If it is missing or older, tell the user to
   install Node.js and stop.

3. Register the server for the user (all projects). Run:

   ```bash
   claude mcp add gen-image --scope user -- node ~/.claude/mcp/gen-image-mcp.mjs
   ```

   Do not add `-e` options and do not ask the user for a key. The server reuses the gateway
   address and key that this Claude Code already uses (`ANTHROPIC_BASE_URL` and
   `ANTHROPIC_AUTH_TOKEN` / `ANTHROPIC_API_KEY`). Only if the user says they use a different
   image service, add `-e IMAGE_API_BASE=https://host/v1 -e IMAGE_API_KEY=... -e IMAGE_MODEL=...`.

4. Verify: run `claude mcp list` and confirm `gen-image` is listed as connected.

5. Tell the user: the tool becomes available after they restart Claude Code (desktop app:
   quit and reopen), then they can say "draw a ..." and the picture is saved under
   `~/gen-image`. If the first picture fails with HTTP 401, 403 or 404, the image model is
   not enabled for their key; tell them to ask the gateway admin.

Do not print or log the user's key at any point.
