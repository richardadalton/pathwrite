<script lang="ts">
  import PathShell from "../../src/PathShell.svelte";
  import StepA from "./StepA.svelte";
  import StepB from "./StepB.svelte";
  import { innerPath } from "./nested-fixture";
</script>

<PathShell
  path={innerPath}
  restoreKey="inner"
  validationDisplay="summary"
  labels={{ next: "InnerNext", complete: "InnerComplete" }}
  steps={{ "inner:inner-a": StepA, "inner:inner-b": StepB }}
/>
