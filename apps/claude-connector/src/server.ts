import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer, type ServerResponse } from "node:http";
import { toNodeHandler } from "@modelcontextprotocol/node";
import { createMcpHandler, fromJsonSchema, McpServer } from "@modelcontextprotocol/server";
import { PathEngine } from "@daltonr/pathwrite-core";
import {
  act,
  submit,
  toolInstructions,
  toolSchema,
  view,
  type ToolInput,
} from "@daltonr/pathwrite-conversation";
import { workflows, type Workflow } from "./workflows.ts";

const port = Number(process.env.PORT ?? 3000);
const publicUrl = (process.env.PUBLIC_URL ?? `http://localhost:${port}`).replace(/\/$/, "");
// Part of the connector's address, so that only people given it can use it.
const key = process.env.CONNECTOR_KEY ?? "";
if (!/^[\w-]{16,}$/.test(key)) {
  console.error("Set CONNECTOR_KEY to at least 16 letters, digits, - or _.");
  process.exit(1);
}

// Runs live in memory only: a restart forgets them, and so does a day.
const KEEP_FOR = 24 * 60 * 60 * 1000;
const MAX_RUNS = 500;
const runs = new Map<string, { workflow: Workflow; engine: PathEngine; startedAt: number }>();
let latest: string | undefined;

async function startRun(workflow: Workflow): Promise<string> {
  for (const [id, { startedAt }] of runs) {
    if (runs.size < MAX_RUNS && Date.now() - startedAt < KEEP_FOR) break;
    runs.delete(id);
  }
  const engine = new PathEngine();
  await engine.start(workflow.path(), { ...workflow.initialData });
  const id = randomBytes(12).toString("base64url");
  runs.set(id, { workflow, engine, startedAt: Date.now() });
  latest = id;
  return id;
}

const inputSchema = fromJsonSchema<ToolInput & { id?: string }>({
  type: "object",
  properties: {
    id: { type: "string", description: "From the first result. Leave out only to start afresh." },
    ...toolSchema.properties,
  },
});
const HOW_TO_START =
  "Call with no arguments to start, then pass id every time. The person submits with the button at page, so give them that link.";

function registerWorkflow(server: McpServer, workflow: Workflow) {
  const { name, title, about, conversation } = workflow;
  server.registerTool(
    name,
    {
      title,
      description: [about, HOW_TO_START, toolInstructions].join("\n\n"),
      inputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async ({ id: given, ...input }) => {
      const reply = (body: unknown, isError = false) => ({
        isError,
        content: [{ type: "text" as const, text: JSON.stringify(body) }],
      });
      const id = given ?? (await startRun(workflow));
      const run = runs.get(id);
      if (run?.workflow !== workflow) {
        return reply(
          { refused: "Nothing has that id. It may have expired. Call without id to start afresh." },
          true
        );
      }
      const state = () => ({ id, page: `${publicUrl}/r/${id}`, ...view(run.engine, conversation) });
      try {
        await act(run.engine, input, conversation);
      } catch (error) {
        return reply({ refused: error instanceof Error ? error.message : String(error), ...state() }, true);
      }
      const now = state();
      console.log(
        `${id.slice(0, 4)} set [${Object.keys(input.set ?? {}).join(", ")}] go ${input.go ?? "-"}: ${now.path}/${now.step.id}`
      );
      return reply(now);
    }
  );
}

const mcp = createMcpHandler(
  () => {
    const server = new McpServer({ name: "pathwrite-workflows", version: "0.3.0" });
    for (const workflow of workflows) registerWorkflow(server, workflow);
    return server;
  },
  { maxRequestBodySize: 100_000, onerror: (error) => console.error("mcp:", error.message) }
);
const handleMcp = toNodeHandler(mcp);

const page = readFileSync(new URL("./page.html", import.meta.url));

function send(res: ServerResponse, status: number, type: string, body: string | Buffer) {
  res.writeHead(status, {
    "content-type": type,
    "cache-control": "no-store",
    "referrer-policy": "no-referrer",
    "x-content-type-options": "nosniff",
    "x-robots-tag": "noindex",
    "content-security-policy":
      "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'",
  });
  res.end(body);
}
const sendJson = (res: ServerResponse, status: number, body: unknown) =>
  send(res, status, "application/json", JSON.stringify(body));

const http = createServer(async (req, res) => {
  try {
    const { pathname } = new URL(req.url ?? "/", "http://localhost");
    if (pathname === `/mcp/${key}`) return void (await handleMcp(req, res));
    if (pathname === "/") {
      const text =
        "This is the Pathwrite connector for Claude, and it is running. There is nothing to see at this address: add the connector's full address, the one with its key, to Claude and ask for help with a car insurance claim or a job application.";
      return send(res, 200, "text/plain", text);
    }
    if (pathname === "/health") return send(res, 200, "text/plain", "ok");
    // For watching a voice conversation, where no link may be shown.
    if (pathname === `/latest/${key}`) {
      if (!latest) return send(res, 404, "text/plain", "Nothing has been started yet.");
      res.writeHead(302, { location: `/r/${latest}`, "cache-control": "no-store" });
      return void res.end();
    }
    const [, id, action] = /^\/r\/([\w-]+)(?:\/(state|submit))?$/.exec(pathname) ?? [];
    if (!id) return send(res, 404, "text/plain", "There is no page at this address.");
    const run = runs.get(id);
    if (!run)
      return send(
        res,
        404,
        "text/plain",
        "Nothing has that id. Runs are forgotten after a day or a restart."
      );
    if (!action && req.method === "GET") return send(res, 200, "text/html; charset=utf-8", page);
    const state = () => ({ title: run.workflow.title, ...view(run.engine, run.workflow.conversation) });
    if (action === "state" && req.method === "GET") return sendJson(res, 200, state());
    if (action === "submit" && req.method === "POST") {
      await submit(run.engine);
      return sendJson(res, 200, state());
    }
    send(res, 405, "text/plain", "Method not allowed.");
  } catch (error) {
    console.error(error);
    if (!res.headersSent) send(res, 500, "text/plain", "Something went wrong.");
    else res.end();
  }
});
http.listen(port, () => console.log(`Listening on ${port}, public address ${publicUrl}`));
for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, () => process.exit(0));
