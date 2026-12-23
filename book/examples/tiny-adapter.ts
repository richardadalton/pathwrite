import { PathEngine, type PathSnapshot } from "@daltonr/pathwrite-core";

function adapt(engine: PathEngine, render: (snapshot: PathSnapshot | null) => void) {
  render(engine.snapshot());
  return engine.subscribe((event) => {
    render("snapshot" in event ? event.snapshot : engine.snapshot());
  });
}

const engine = new PathEngine();
await engine.start({ id: "signup", steps: [{ id: "name" }, { id: "done" }] });

const stop = adapt(engine, (s) => console.log(s ? `[${s.stepId}] name: ${s.data.name ?? ""}` : "[nothing]"));
await engine.setData("name", "Ann");
await engine.cancel();
stop();
