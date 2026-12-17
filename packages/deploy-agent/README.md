# veolms-deploy

Set up [VeoLMS](https://veolms.org) on your own server with AI.

```bash
npx veolms-deploy          # our agent: bring a Claude, OpenAI, Gemini or Grok API key
npx veolms-deploy mcp      # MCP server for Claude, Codex, Cursor, Gemini CLI, VS Code
```

Give it your server's IP address and your academy's address. The AI checks
the server and the domain, opens ports 80 and 443, runs the VeoLMS installer,
follows it, and fixes or explains anything that goes wrong.

Your AI key goes only to your AI company and your server password only to
your server. Nothing is sent to VeoLMS. Secrets in server output are hidden
before the AI sees them.

Guide: https://veolms.org/docs/self-host/ai · How it works: [ARCHITECTURE.md](ARCHITECTURE.md)

## Develop

```bash
pnpm --filter veolms-deploy test        # unit tests, no network
pnpm --filter veolms-deploy typecheck
pnpm --filter veolms-deploy build       # dist/cli.js
pnpm --filter veolms-deploy start -- --help
```

For a test server, `VEOLMS_INSTALL_COMMAND` replaces
`curl -fsSL https://veolms.org/install | sh -s --`.
