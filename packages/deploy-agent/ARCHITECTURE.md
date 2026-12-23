# Deploy VeoLMS with AI: architecture

Goal: a creator gives an AI their server's address and a domain, and the AI
sets up VeoLMS on that server with no further typing. It must work with any
AI: Claude, ChatGPT, Gemini, Grok, Codex, Cursor and others.

## Main way: on the server, three choices

`curl -fsSL https://veolms.org/install | sh` (deploy/get.sh) installs Docker,
downloads the kit to /opt/veolms, then asks:

1. **Automatic** (default, free): runs install.sh, saves its output to
   install.log, then `helper.sh server extras` connects VeoLMS Media
   (below), and later asks for Google sign-in and email keys, testing each. If the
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

## How it works

`helper.sh` runs the bundled agent (`veolms-setup.mjs`, built by `pnpm bundle`
at release time) in a throwaway `node:24-slim` container with
`--privileged --pid=host --network=host`. Each command goes through
`nsenter -t 1` into the server's own namespaces (`LocalShell` in `src/shell.ts`),
so the tools see the server's files, Docker and firewall directly, and nothing
is installed on the server. Later: `./veolms settings [feature]` and `./veolms ai`.

- **The tools are the product; the AI is a driver.** Installing is already one
  command (`deploy/get.sh`). The AI's job is the part that varies: reading
  the server, spotting a wrong DNS record, a closed port, a full disk or a
  failed service, and fixing or explaining it.
- **Everything runs on the creator's server.** AI keys go only to that AI's own
  company and are never saved. Nothing here costs VeoLMS money.
- **Any AI.** Our agent speaks to Claude (Anthropic SDK), OpenAI and Grok
  (OpenAI SDK, Responses API) and Gemini (Google GenAI SDK) through one small
  interface (`src/agent/model.ts`).

## Connecting VeoLMS Media

`configure_feature storage` asks for no keys, only what to connect: video
streaming (`videos`), file storage (`files`) or both. `src/settings.ts` calls Veo
Media's `POST /connect/v1/start` with the academy's address and those services
and prints the link it returns; the creator approves it in the browser and pastes
a 6-digit code; `POST /connect/v1/finish` returns the settings: 6 for videos, 9
for files plus the webhook secret, 15 for both. Only the names of the chosen
services are accepted, all are required, and none may hold a line break or a
quote. Files alone never replace a webhook secret that is already set. They are
saved with the usual restart and rollback, each service is tested, and the
website is rebuilt when it was published for another `CDN_URL` (its stamp tells),
because that address is part of its files. The AI never sees the code, the
connection secret or the secret settings.

`POST /connect/v1/confirm` then says whether the settings were kept: yes once
the academy is back up and the tests pass (Veo Media turns off its older keys for
these services), no when the earlier settings were restored or the creator declined (it turns off the new ones), and nothing
when a test failed or the restore is not certain. A failed confirm never fails the setup.

Without Docker, `pnpm connect:media` (`cli.ts source`, `src/source.ts`) uses the
same link and code, and writes the repository's `.env`. The owner restarts the
API; a signed webhook about no video then makes the API answer with a hash of
its video and storage keys, and only the hash of those in .env leads to the
tests and the yes above. Undo puts the earlier .env back unless it was changed
meanwhile, and turns off the new keys only once the API no longer has them. With
video streaming, both ways send the same webhook to the academy's public address
and warn when it does not arrive.

Choosing an own bucket (`storage_own`) while Veo Media streams the videos first
asks whether to keep that (default yes); anything disconnected needs a second
confirmation (default no). A no to keeping deletes the `VEO_MEDIA_*` lines from
.env. When the files are at Veo Media (`STORAGE_ENDPOINT` and `CDN_URL` tell),
the same save deletes their `CDN_*` lines and makes a new `CDN_SIGNING_SECRET`,
and the website is rebuilt; an owner's own `CDN_URL` stays. If the academy was
connected to Veo Media after the question, nothing is saved.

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

| File                                                 | What it does                                                                                |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `src/shell.ts`                                       | The Shell interface; LocalShell runs on the server itself (nsenter in the helper container) |
| `src/settings.ts`                                    | Feature keys: questions, saving into .env with rollback, real tests, Cloudflare DNS         |
| `src/source.ts`                                      | `pnpm connect:media`: VeoLMS Media for an academy without Docker                            |
| `src/redact.ts`                                      | Hides secrets in text                                                                       |
| `src/tools.ts`                                       | The deploy tools: name, description, input schema, read-only or change, run                 |
| `src/agent/model.ts`                                 | The provider interface and picking a provider from a key                                    |
| `src/agent/anthropic.ts` / `openai.ts` / `gemini.ts` | One adapter per provider                                                                    |
| `src/agent/prompt.ts`                                | What the AI is told                                                                         |
| `src/agent/run.ts`                                   | The loop: ask the model, run tools, ask for approval, repeat                                |
| `src/cli.ts`                                         | `server ai`, `server extras`, and `server settings` (on the server); `source`               |

## Shipping

The release workflow builds `veolms-setup.mjs` (`pnpm --filter veolms-deploy bundle`)
and ships it with `helper.sh` inside `veolms-deploy.tar.gz`.
