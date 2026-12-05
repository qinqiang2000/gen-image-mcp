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

3. Check whether an API key is available in the current environment (`IMAGE_API_KEY`,
   `OPENAI_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, or `ANTHROPIC_API_KEY`) and whether this
   session is running inside a hosted-auth / `strictPluginOnlyCustomization` desktop build:

   - **If a key env var is present (typical CLI or standard desktop app)**:
     Register the server without `-e` options:
     ```bash
     claude mcp add gen-image --scope user -- node ~/.claude/mcp/gen-image-mcp.mjs
     ```
     The server reuses `ANTHROPIC_BASE_URL` and `ANTHROPIC_AUTH_TOKEN` / `ANTHROPIC_API_KEY`.
     Only if the user says they use a different image service, add
     `-e IMAGE_API_BASE=https://host/v1 -e IMAGE_API_KEY=... -e IMAGE_MODEL=...`.

   - **If no key env var is present (e.g. Claude Desktop with host-managed auth, where
     `CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST` is set and token env vars are omitted)**:
     Ask the user for their gateway/image API key (or ask them to save it to macOS Keychain),
     then pass `-e IMAGE_API_KEY=...` (and `-e IMAGE_API_BASE=...` if `ANTHROPIC_BASE_URL` is unset)
     when registering:
     ```bash
     claude mcp add gen-image --scope user -e IMAGE_API_KEY="<key>" -- node ~/.claude/mcp/gen-image-mcp.mjs
     ```

   - **Note on Desktop builds with `strictPluginOnlyCustomization: ["mcp"]`**:
     In hosted 3P desktop builds that enforce `strictPluginOnlyCustomization: ["mcp"]`,
     user-level MCP servers registered in `~/.claude.json` are ignored by the desktop Code tab
     even after restarting the app (they still work in the `claude` CLI). Inform the user of
     this if detected, and set up a user-global Skill under `~/.claude/skills/gen-image/`
     (which desktop builds DO load across all working directories) that calls the local script
     or `~/.claude/mcp/gen-image-mcp.mjs` with `IMAGE_API_KEY`.

4. Verify: run `claude mcp list` and confirm `gen-image` is listed as connected.

5. Tell the user: in CLI or standard desktop builds, the tool becomes available after they
   restart Claude Code (desktop app: quit and reopen), then they can say "draw a ..." and
   the picture is saved under `~/gen-image`. If the first picture fails with HTTP 401, 403
   or 404, the image model is not enabled for their key; tell them to ask the gateway admin.

Do not print or log the user's key at any point.
