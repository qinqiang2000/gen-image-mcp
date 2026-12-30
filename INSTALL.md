# Install or upgrade gen-image-mcp 0.3.0

This single Node.js server provides `generate_image`, `generate_video` and `get_video`.
Video needs a compatible gateway and separately granted access. Installation does not grant access.
Never ask the user to paste credentials into chat. Never print keys or write them into the downloaded file.

1. Check `node --version` (18+). Check whether the client permits user MCP servers. If blocked by
   `strictPluginOnlyCustomization`, do not bypass the policy or register a blocked server. Explain the
   restriction and use an administrator-approved integration only.
2. Check the existing registration and file before making changes. If an existing installation has
   custom Keychain logic or other local edits, preserve that integration; do not blindly replace it.
   For a fresh install or a standard upgrade, download the pinned release, verify it, and back up the old file:

   ```bash
   set -e
   dest="$HOME/.claude/mcp/gen-image-mcp.mjs"
   mkdir -p "$HOME/.claude/mcp"
   work=$(mktemp -d "$HOME/.claude/mcp/download.XXXXXXXX")
   curl -fsSL https://raw.githubusercontent.com/qinqiang2000/gen-image-mcp/v0.3.0/index.mjs -o "$work/index.mjs"
   expected=fd4946ccd05312836e19c47bc30f7a80c29cbcbbf9ca82695f56764c58593c1c
   node -e 'const fs=require("node:fs"),crypto=require("node:crypto"); if(crypto.createHash("sha256").update(fs.readFileSync(process.argv[1])).digest("hex")!==process.argv[2])process.exit(1)' "$work/index.mjs" "$expected"
   node --check "$work/index.mjs"
   if [ -f "$dest" ]; then cp -p "$dest" "$dest.bak.$(date +%s)"; fi
   mv "$work/index.mjs" "$dest"
   rmdir "$work"
   ```

3. Reuse the configured gateway URL and credentials. If `gen-image` is already registered with this
   file, keep its configuration and skip registration. Otherwise run:

   ```bash
   claude mcp add gen-image --scope user -- node ~/.claude/mcp/gen-image-mcp.mjs
   ```

   The MCP process needs `IMAGE_API_BASE` (ending in `/v1`) or `ANTHROPIC_BASE_URL` and a matching
   `IMAGE_API_KEY` or existing compatible gateway credential. Check only whether variables are set.
   If the host does not export credentials, use a secure local environment or approved Keychain wrapper
   to inject `IMAGE_API_KEY`; the stock script does not read the Keychain directly.

4. Run `claude mcp list` and confirm `gen-image` is connected. Restart the client to reload tools.
   Confirm that all three tools are available without generating billable media.
   Images are saved under `~/gen-image` by default.

For video-enabled gateways, the same server exposes `generate_video` and `get_video`.
Use `16:9` for landscape or `9:16` for phone/portrait; only pass an `image_path` the user selected for upload.
When a job is pending, use `get_video` with its existing ID instead of creating another.
Video files go to `~/gen-video` unless `VIDEO_OUTPUT_DIR` is set. Do not run a billable generation as an install check.

Do not print or log the user's key at any point.
