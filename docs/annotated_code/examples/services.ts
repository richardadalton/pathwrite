import { defineServices } from "@daltonr/pathwrite-core";

let calls = 0;
const services = defineServices({
  getRoles: {
    cache: "auto",
    retry: 1,
    fn: async () => {
      calls++;
      if (calls === 1) throw new Error("server busy");
      return ["admin", "editor"];
    },
  },
});

const [a, b] = await Promise.all([services.getRoles(), services.getRoles()]);
console.log(a, a === b, "calls:", calls);

await services.getRoles();
console.log("calls after asking again:", calls);
