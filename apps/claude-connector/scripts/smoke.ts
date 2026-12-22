// Drives a running server the way Claude does, over both MCP versions.
// Usage: node scripts/smoke.ts https://host/mcp/<key>
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import assert from "node:assert/strict";

const address = process.argv[2];
if (!address) throw new Error("Pass the connector's address.");

const origin = new URL(address).origin;

for (const mode of ["legacy", "auto"] as const) {
  const client = new Client({ name: "smoke", version: "1.0.0" }, { versionNegotiation: { mode } });
  await client.connect(new StreamableHTTPClientTransport(new URL(address)));
  const { tools } = await client.listTools();
  assert.deepEqual(
    tools.map((tool) => tool.name),
    ["insurance_claim", "job_application"]
  );
  const call = async (args: Record<string, unknown>, name = "insurance_claim") => {
    const result = await client.callTool({ name, arguments: args });
    const [block] = result.content as { type: string; text: string }[];
    return { isError: result.isError === true, text: block.text };
  };
  const { id } = JSON.parse((await call({})).text);
  const go = async (args: Record<string, unknown>) => JSON.parse((await call({ id, ...args })).text);
  const next = (set: Record<string, unknown>) => go({ set, go: "next" });
  const submit = async () => (await fetch(`${origin}/r/${id}/submit`, { method: "POST" })).json();

  await next({ anyoneHurt: "no", safeNow: "yes" });
  await next({ policyNumber: 1001 });
  const incidentDate = new Date().toISOString().slice(0, 10);
  await next({ incidentType: "collision", incidentDate, incidentPlace: "Main Street" });
  assert.equal((await next({ account: "Hit from behind", otherVehicles: 1 })).step.id, "vehicles");
  assert.equal((await go({ go: "sub_path", sub_path: "add" })).path, "vehicle");
  await next({ description: "White van", stopped: "no", registration: "unknown" });
  await next({ damage: "Dented door" });
  assert.equal((await go({ go: "next" })).step.id, "police");
  assert.equal((await submit()).status, "idle", "an unfinished claim must not submit");
  await next({ policeReference: "PC-1" });
  assert.equal((await next({ canDrive: "yes" })).canSubmit, true);
  assert.match((await go({ go: "next" })).refused, /Only the person/);
  assert.equal((await submit()).status, "completed");
  assert.equal((await go({})).status, "completed");
  assert.equal((await call({ id: "nope" })).isError, true);

  // The job application, a workflow with no descriptions of its own.
  const job = JSON.parse((await call({}, "job_application")).text);
  assert.ok(job.fields.roleId.options.includes("design"));
  assert.equal((await call({ id: job.id })).isError, true, "an id belongs to its own workflow");
  const apply = async (set: Record<string, unknown>) =>
    JSON.parse((await call({ id: job.id, set, go: "next" }, "job_application")).text);
  await apply({ roleId: "design" });
  await apply({ yearsExperience: 1, skills: "Figma" });
  assert.match((await apply({})).blockingError, /2 years/);
  console.log(`${mode}: ok, protocol ${client.getNegotiatedProtocolVersion()}`);
  await client.close();
}
assert.match(await (await fetch(origin)).text(), /it is running/);
assert.equal((await fetch(`${origin}/r/unknown`)).status, 404);
const wrongKey = await fetch(address.slice(0, -1) + (address.endsWith("x") ? "y" : "x"), { method: "POST" });
assert.equal(wrongKey.status, 404);
console.log("wrong key: refused");
