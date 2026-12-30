// Runs the claim's tests in this page, with just enough of a test runner to do it.
import defineTests from "./claim-workflow.test.js";

const expect = (actual) => ({
  toBe(wanted) {
    if (!Object.is(actual, wanted)) throw new Error(`Expected ${wanted}, but got ${actual}`);
  },
  toEqual(wanted) {
    const [got, want] = [actual, wanted].map((value) => JSON.stringify(value));
    if (got !== want) throw new Error(`Expected ${want}, but got ${got}`);
  },
});
const tests = [];
defineTests({ test: (name, run) => tests.push({ name, run }), expect });

const list = document.getElementById("test-list");
const button = document.getElementById("test-run");
const result = document.getElementById("test-result");
const rows = tests.map(({ name }) => {
  const row = document.createElement("li");
  row.append(name);
  return row;
});
list.replaceChildren(...rows);
button.disabled = false;

button.addEventListener("click", async () => {
  let failed = 0;
  let spent = 0;
  rows.forEach((row) => (row.className = ""));
  result.textContent = "Running";
  for (const [i, { name, run }] of tests.entries()) {
    const began = performance.now();
    try {
      await run();
      rows[i].className = "passed";
      rows[i].replaceChildren(name);
    } catch (error) {
      failed++;
      rows[i].className = "failed";
      rows[i].replaceChildren(`${name}: ${error.message}`);
    }
    spent += performance.now() - began;
    // So that the ticks can be seen arriving. This wait is not counted.
    await new Promise((done) => setTimeout(done, 60));
  }
  const time = spent < 1 ? "under a millisecond" : `${Math.round(spent)} ms`;
  result.textContent = failed ? `${failed} of ${tests.length} failed` : `${tests.length} passed in ${time}`;
  button.textContent = "Run them again";
});
