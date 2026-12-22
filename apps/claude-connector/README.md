# Pathwrite connector for Claude

An experiment: can a Pathwrite path shape and control a conversation in the Claude app, typed or spoken?

It runs two workflows, each its own package, through one general adapter:

- `apps/shared-workflows/*`: the paths. Every rule is there.
- `apps/conversation-adapter`: the engine's actions and snapshot, for a conversation. No state, no rules, and nothing
  about Claude or any one path.
- `src/workflows.ts`: which workflows this server offers, and how to talk about each step. The insurance claim describes
  its own fields; the job application was written for forms, so its fields are given here.
- `src/server.ts`: the MCP endpoint, with one tool for each workflow, and the page.

Claude is only the front end: it works the engine and gets the snapshot back. The person submits on a web page that
follows the conversation, never through Claude. `apps/vue-demos/demo-vue-insurance` runs the same claim as a form.

## Deploy it

Put `DEPLOY_SERVER=user@host` and `PUBLIC_URL=https://<host>` in `.deploy.env`, then run `npm install` and
`./deploy.sh`. The container publishes no port: a reverse proxy on the server's `proxy` Docker network reaches it at
`http://pathwrite-claude:3000`. The key is made on the server at the first deploy, in `~/pathwrite-claude/.env`.

Then check it from anywhere: `npm run smoke -- https://<host>/mcp/<key>`

## Connect Claude

On claude.ai: Customize > Connectors > + > Add custom connector, with `https://<host>/mcp/<key>` and no sign-in.
Then say you have had an accident and want to use the connector. `https://<host>/latest/<key>` shows the newest run,
live. After the tool's name or inputs change, Claude may need the connector refreshed, and a new chat.

## Limits

Use made-up details. Anyone with the address can use the connector, there is no sign-in, and answers pass through
Claude. Runs are held in memory: a restart or a day forgets them. Submitting sends nothing.
