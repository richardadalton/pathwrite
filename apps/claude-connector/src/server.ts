import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer, type ServerResponse } from "node:http";
import { toNodeHandler } from "@modelcontextprotocol/node";
import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { PathEngine } from "@daltonr/pathwrite-core";
import { act, view, type Action } from "./adapter.ts";
import { createClaimPath } from "./claim-path.ts";
import { demoPolicies } from "./policies.ts";

const port = Number(process.env.PORT ?? 3000);
const publicUrl = (process.env.PUBLIC_URL ?? `http://localhost:${port}`).replace(/\/$/, "");
// Part of the connector's address, so that only people given it can use it.
const key = process.env.CONNECTOR_KEY ?? "";
if (!/^[\w-]{16,}$/.test(key)) {
  console.error("Set CONNECTOR_KEY to at least 16 letters, digits, - or _.");
  process.exit(1);
}

// Claims live in memory only: a restart forgets them, and so does a day.
const KEEP_FOR = 24 * 60 * 60 * 1000;
const MAX_CLAIMS = 500;
const claims = new Map<string, { engine: PathEngine; startedAt: number }>();
let latest: string | undefined;

async function startClaim(): Promise<string> {
  for (const [id, { startedAt }] of claims) {
    if (claims.size < MAX_CLAIMS && Date.now() - startedAt < KEEP_FOR) break;
    claims.delete(id);
  }
  const engine = new PathEngine();
  await engine.start(createClaimPath(demoPolicies()), {});
  const id = randomBytes(12).toString("base64url");
  claims.set(id, { engine, startedAt: Date.now() });
  latest = id;
  return id;
}

const DESCRIPTION = `
Takes a person through a car insurance claim by conversation. A demo: tell them to use made-up details, and that nothing goes to an insurer.

You are the form. A workflow engine on the server decides the steps and checks the answers; you talk to the person and work the form for them. Call with no arguments to start, then pass claim_id every time.

Each call can fill in fields of the current step (set), then move (go). Usually do both at once: set what the person told you and go "next". Every result is the engine's state afterwards:
- step and fields: what to ask for now. Where a field has options, set one of them exactly.
- fieldErrors: what still stops this step. blockingError: why a move was refused. Explain these in plain words; they cannot be argued away.
- fieldWarnings: tell the person, but they do not stop anything.
- error: something failed on the server. Offer to go "retry".
- subPaths: extra forms this step can open, such as one per vehicle. While one is open, outerSteps shows the main steps. Finishing its last step returns to the step that opened it.
- steps: where they are. To correct an earlier answer, go to that step, set it, then go "next" through the steps after it.

People tell the whole story at once. Remember what they said and fill it in when its step comes up, making several calls in a row without asking again for anything they already told you. Only ever set what they said: never guess. If someone may be in danger, deal with that first. Ask one or two short questions at a time, and read back names, numbers and dates that may have been misheard.

When canSubmit is true, read the claim back briefly and ask them to press Submit on the page. You cannot submit it. It is submitted only when status is "completed".`.trim();

const mcp = createMcpHandler(
  () => {
    const server = new McpServer({ name: "pathwrite-insurance-claim", version: "0.2.0" });
    server.registerTool(
      "insurance_claim",
      {
        title: "Car insurance claim",
        description: DESCRIPTION,
        inputSchema: z.object({
          claim_id: z
            .string()
            .optional()
            .describe("From the first result. Leave out only to start a new claim."),
          set: z
            .record(z.string(), z.union([z.string(), z.number(), z.boolean()]))
            .optional()
            .describe('Values for the current step, by field name, for example {"fieldName": "value"}.'),
          go: z.enum(["next", "previous", "retry", "step", "sub_path"]).optional(),
          step: z.string().optional().describe('With go "step": the id of the step to go to.'),
          sub_path: z.string().optional().describe('With go "sub_path": its name in subPaths.'),
          item: z
            .number()
            .int()
            .min(1)
            .optional()
            .describe("With a sub-path that changes something in a list: its place, from 1."),
        }),
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: false,
          openWorldHint: false,
        },
      },
      async ({ claim_id, set, go, step, sub_path, item }) => {
        const reply = (body: unknown, isError = false) => ({
          isError,
          content: [{ type: "text" as const, text: typeof body === "string" ? body : JSON.stringify(body) }],
        });
        const id = claim_id ?? (await startClaim());
        const claim = claims.get(id);
        if (!claim)
          return reply("No such claim. It may have expired. Call without claim_id to start one.", true);
        const state = () => ({ claim_id: id, page: `${publicUrl}/c/${id}`, ...view(claim.engine) });

        let action: Action["go"];
        if (go === "step") action = { step: step ?? "" };
        else if (go === "sub_path") action = { subPath: sub_path ?? "", item };
        else action = go;
        try {
          await act(claim.engine, { set, go: action });
        } catch (error) {
          return reply({ refused: error instanceof Error ? error.message : String(error), ...state() }, true);
        }
        const now = state();
        console.log(
          `${id.slice(0, 4)} set [${Object.keys(set ?? {}).join(", ")}] go ${go ?? "-"}: ${now.path}/${now.step.id}`
        );
        return reply(now);
      }
    );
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
        "This is the Pathwrite connector for Claude, and it is running. There is nothing to see at this address: add the connector's full address, the one with its key, to Claude and ask for help with a car insurance claim.";
      return send(res, 200, "text/plain", text);
    }
    if (pathname === "/health") return send(res, 200, "text/plain", "ok");
    // For watching a voice conversation, where no link may be shown.
    if (pathname === `/latest/${key}`) {
      if (!latest) return send(res, 404, "text/plain", "No claim has been started yet.");
      res.writeHead(302, { location: `/c/${latest}`, "cache-control": "no-store" });
      return void res.end();
    }
    const [, id, action] = /^\/c\/([\w-]+)(?:\/(state|submit))?$/.exec(pathname) ?? [];
    if (!id) return send(res, 404, "text/plain", "There is no page at this address.");
    const engine = claims.get(id)?.engine;
    if (!engine)
      return send(res, 404, "text/plain", "No such claim. They are forgotten after a day or a restart.");
    if (!action && req.method === "GET") return send(res, 200, "text/html; charset=utf-8", page);
    if (action === "state" && req.method === "GET") return sendJson(res, 200, view(engine));
    if (action === "submit" && req.method === "POST") {
      await engine.settled();
      if (view(engine).canSubmit) await engine.next();
      return sendJson(res, 200, view(engine));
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
