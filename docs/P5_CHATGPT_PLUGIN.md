# ChatGPT → Life Hub (personal MCP plugin)

## Goal

Use **ChatGPT itself as the recording input**. In a ChatGPT Work chat where the personal Life Hub plugin is connected, a message such as "책 A 115페이지까지 읽었어" is understood as an in-progress book update. ChatGPT submits it as a **pending candidate** to Life Hub.

The editable reading preview (`preview_reading_record` and its widget) was removed on 2026-12-26: ChatGPT gets the proposal tools and no UI.

This is different from Codex. No local CLI, GitHub workflow, or GPT Action is required in the final workflow.

## Flow

```
ChatGPT conversation (with installed Life Hub plugin)
  → propose_reading_record (OAuth MCP tool)
  → Life Hub D1 inbox: source=chatgpt, status=pending
  → letterbookxd inbox: user reviews edition/title and approves
  → letterbookxd is source of truth (verified receipt back to Life Hub)
```

Important: confirming the tool call in ChatGPT **does not replace** the destination app's final approval. The only write is to the private Life Hub inbox. Do not claim a completed book or a final record before the destination receipt.

A plugin *skill* can teach the model when to suggest records, but it cannot by itself grant MCP network access.

## Configure the plugin

1. Deploy the Life Hub Worker, D1 migrations and OAuth KV as described in [DEPLOY_FROM_WEB.md](DEPLOY_FROM_WEB.md). No new secret is necessary for ChatGPT (same owner password, separate OAuth grant).
2. In **ChatGPT Plugins** on the web, choose **+ → Add custom MCP server**. Name it `Life Hub` and set the URL to `https://<your-worker>.workers.dev/mcp`. Set authentication to OAuth if offered; never use No authentication for this private inbox.
3. Prefer CIMD when supported by the server/client; with DCR, the server permits only a single approved ChatGPT callback. The stable callback is `https://chatgpt.com/connector_platform_oauth_redirect` (supported by the existing OAuth issuer-identification design). Legacy callback-ID-specific URIs of the form `https://chatgpt.com/connector/oauth/<id>` are restricted as well.
4. Create and install the personal plugin. In ChatGPT **Work** on the web, select `@Life Hub` to enable it for that message. Invoke it with an actual reading update.
5. The first authorized tool call leads to a Life Hub consent screen. Confirm that it states **ChatGPT** and `hub:propose`; enter the owner password **on Life Hub**, never in chat. Test the OAuth flow on your account before using real records.
6. Report a reading update. Verify that the response is pending and that letterbookxd can see the candidate; complete its own review/approval.

Plugin availability can differ by plan and workspace settings. The current [OpenAI Plugins quickstart](https://developers.openai.com/plugins/quickstart) shows how to create a personal MCP plugin and invoke it from Work; a successful connection in this user's specific account has **not** been verified by this code change. The normal unconnected chat and a GitHub repository connection alone cannot invoke Life Hub.

## Tool behavior and safety

- `propose_reading_record` already exists. It accepts `{ "title": "책 A", "state": "reading", "current_page": 115 }`. A new candidate is produced only after a deliberate submit/action, with source derived from the ChatGPT OAuth role.
- All tool requests require the server's authenticated OAuth `/mcp` resource. ChatGPT cannot impersonate Claude or Codex with a payload, or obtain another connector's private candidate status.
- Authentication remains owner password + PKCE, bound resource, rotating tokens. DCR allows only a **single** callback URI per registration and refuses unrelated hosts/paths. Resource and role checks are applied on each MCP request.
- Do not put real records, owner tokens, OAuth secrets or full chat transcripts into the public GitHub repository.
- This feature **does not sync existing ChatGPT memories or prior conversations automatically**. The model must call the connected tool for an actual event.

## Current scope

The ChatGPT OAuth profile and source identity are implemented. That a specific ChatGPT account is connected has not been verified.

Official developer references: [Authenticate users](https://developers.openai.com/plugins/build/auth).
