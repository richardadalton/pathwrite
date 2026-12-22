# Pathwrite connector for Claude

An experiment: can a Pathwrite path shape and control a conversation in the Claude app, typed or spoken?

The server runs a car insurance claim, a `PathDefinition` with choices, skips, sub-paths and async guards, on a
`PathEngine`. Claude is only the front end: it gets one tool, `insurance_claim`, whose actions are the engine's own
(`setData`, `next`, `previous`, `goToStepChecked`, `startSubPath`, `retry`), and it gets the snapshot back. The person
submits on a web page that follows the conversation, never through Claude.

- `src/claim-path.ts`: the path. Every rule is here.
- `src/adapter.ts`: the engine's actions and snapshot, for a conversation. No state and no rules.
- `src/server.ts`: the MCP endpoint and the page.

## Deploy it

Put `DEPLOY_SERVER=user@host` and `PUBLIC_URL=https://<host>` in `.deploy.env`, then run `npm install` and
`./deploy.sh`. The container publishes no port: a reverse proxy on the server's `proxy` Docker network reaches it at
`http://pathwrite-claude:3000`. The key is made on the server at the first deploy, in `~/pathwrite-claude/.env`.

Then check it from anywhere: `npm run smoke -- https://<host>/mcp/<key>`

## Connect Claude

On claude.ai: Customize > Connectors > + > Add custom connector, with `https://<host>/mcp/<key>` and no sign-in.
Then say you have had an accident and want to use the connector. `https://<host>/latest/<key>` shows the newest claim,
live. After the tool's name or inputs change, Claude may need the connector refreshed, and a new chat.

## Limits

Use made-up details. Anyone with the address can use the connector, there is no sign-in, and answers pass through
Claude. Claims are held in memory: a restart or a day forgets them. Submitting sends nothing.
