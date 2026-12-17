# Deploy VeoLMS with AI: architecture

Goal: a creator gives an AI their server's address and a domain, and the AI
sets up VeoLMS on that server with no further typing. It must work with any
AI: Claude, ChatGPT, Gemini, Grok, Codex, Cursor and others.

## Main way: on the server, three choices

`curl -fsSL https://veolms.org/install | sh` (deploy/get.sh) installs Docker,
downloads the kit to /opt/veolms, then asks:

1. **Automatic** (default, free): runs install.sh, saves its output to
   install.log, then `helper.sh server extras` asks for email, Google
   sign-in, storage and payment keys one at a time and tests each. If the
   install fails, it offers the AI with `server ai --fix` (the AI reads the
   end of install.log first).
2. **With AI**: `helper.sh server ai`: asks for the AI key and runs the same
   agent and tools as below, on this server.
3. **Manual**: prints the steps and stops.

helper.sh runs the bundled agent (veolms-setup.mjs, built by `pnpm bundle`
at release time) in a throwaway `node:24-slim` container with
`--privileged --pid=host --network=host`. Each command goes through
`nsenter -t 1` into the server's own namespaces (LocalShell in
src/shell.ts), so the tools see the server's files, Docker and firewall
exactly as over SSH, and nothing is installed on the server. Later:
`./veolms settings [feature]` and `./veolms ai`.

## From another computer: three ways in, one set of tools

```
                ┌─────────────────────────────────────────────────────────┐
 1. Our agent   │ npx veolms-deploy                                       │
    (any API    │   asks: server, domain, AI key (Claude/OpenAI/Gemini/   │
    key)        │   Grok)  →  runs the AI loop on the creator's computer   │
                └───────────────┬─────────────────────────────────────────┘
                                │
 2. Their AI    ┌───────────────▼─────────────────────────────────────────┐
    app (MCP)   │ npx veolms-deploy mcp   (MCP server over stdio)         │
    Claude,     │   the AI app's own model calls the same tools; no key   │
    Codex,      │   needed beyond the app's own subscription               │
    Cursor,     └───────────────┬─────────────────────────────────────────┘
    Gemini CLI                  │
                ┌───────────────▼─────────────────────────────────────────┐
                │ Deploy tools (src/tools.ts)                              │
                │  connect_server · check_domain · open_web_ports ·        │
                │  install_veolms · install_progress · academy_status ·    │
                │  read_logs · update_veolms · run_command                 │
                └───────────────┬─────────────────────────────────────────┘
                                │ SSH (ssh2, from the creator's computer)
                ┌───────────────▼─────────────────────────────────────────┐
                │ The creator's server                                     │
                │  curl -fsSL https://veolms.org/install | sh -s -- …      │
                │  → Docker, /opt/veolms, HTTPS, "Your academy is online"  │
                └──────────────────────────────────────────────────────────┘

 3. Any AI with a terminal (Claude Code, Codex CLI, Gemini CLI): a prompt on
    the docs page tells it to SSH in and run the one command. No install.
```

Why this shape:

- **The tools are the product; the AI is a driver.** Installing is already one
  command (`deploy/get.sh`). The AI's job is the part that varies: reading
  the server, spotting a wrong DNS record, a closed port, a full disk or a
  failed service, and fixing or explaining it. So the tools are few,
  high-level and safe, and every way in uses the same ones.
- **Everything runs on the creator's computer.** Server passwords, SSH keys
  and AI keys never reach VeoLMS. The AI key goes only to that AI's own
  company. Nothing here costs VeoLMS money (no hosted agent, no servers).
- **Any AI.** Our agent speaks to Claude (Anthropic SDK), OpenAI and Grok
  (OpenAI SDK, Responses API) and Gemini (Google GenAI SDK) through one small
  interface (`src/agent/model.ts`). The MCP server works with any MCP app.
  ChatGPT and Gemini in a browser cannot reach a server; those users use
  way 1 with an OpenAI or Gemini key.

## Safety

- **Secrets stay out of the AI.** Every tool's output goes through
  `src/redact.ts`: `.env` values, passwords, tokens, private keys and the
  setup key are replaced with `[hidden]` before the AI sees them. In our
  agent the setup link is printed to the creator directly; the AI only
  learns that it exists. Over MCP the link is returned once, because the AI
  app is what shows it to the creator.
- **The server password is never a tool input.** Our agent asks for it with
  hidden typing. Over MCP it comes from `VEOLMS_SSH_PASSWORD` in the app's
  MCP settings, or an SSH key (recommended).
- **Changes need a yes.** Read-only tools run freely. Our agent asks once
  before it starts ("Install VeoLMS on … for …?"), then the named deploy
  tools run on their own. `run_command` (anything outside the named tools)
  asks every time unless `--trust`. MCP marks tools with read-only and
  destructive hints, so the AI app asks the creator in its own way.
- **Install survives a dropped connection.** `install_veolms` starts the
  install in the background on the server (`setsid`, log in
  `/var/log/veolms-install.log`); `install_progress` waits up to 50 seconds
  at a time and reads the log. A laptop going to sleep does not stop it.
- **Cost shown.** At the end of every run (finished, stopped or failed) our
  agent prints the tokens used and an estimate at list price
  (`src/agent/usage.ts`; prices copied from `packages/contracts/src/ai.ts`).
- **Limits.** At most 60 AI turns, each command times out, outputs are cut
  to the last 12,000 characters.

## Files

| File                                                 | What it does                                                                                         |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `src/shell.ts`                                       | The Shell interface; LocalShell runs on the server itself (nsenter in the helper container)          |
| `src/ssh.ts`                                         | One SSH connection (key, ssh-agent or password), run a command with timeout                          |
| `src/settings.ts`                                    | Feature keys: questions, saving into .env with rollback, real tests, Cloudflare DNS                  |
| `src/redact.ts`                                      | Hides secrets in text                                                                                |
| `src/tools.ts`                                       | The deploy tools: name, description, input schema, read-only or change, run                          |
| `src/agent/model.ts`                                 | The provider interface and picking a provider from a key                                             |
| `src/agent/anthropic.ts` / `openai.ts` / `gemini.ts` | One adapter per provider                                                                             |
| `src/agent/prompt.ts`                                | What the AI is told                                                                                  |
| `src/agent/run.ts`                                   | The loop: ask the model, run tools, ask for approval, repeat                                         |
| `src/mcp.ts`                                         | MCP server over stdio with the same tools                                                            |
| `src/cli.ts`                                         | `veolms-deploy` (agent over SSH), `mcp`, `settings`, and `server ai/extras/settings` (on the server) |

## Shipping

The kit carries the bundle (veolms-setup.mjs) and helper.sh; the release
workflow builds and tests them. For the from-another-computer ways:

Published to npm as `veolms-deploy`, so `npx veolms-deploy` works on any
computer with Node 20+. Until it is published, run it from this repository:
`pnpm --dir packages/deploy-agent start`.
