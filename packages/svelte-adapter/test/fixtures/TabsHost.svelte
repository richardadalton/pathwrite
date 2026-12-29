<script lang="ts">
  import PathShell from "../../src/PathShell.svelte";
  import { usePathContext } from "../../src/index.svelte";
  import CityStep from "./CityStep.svelte";
  import StepB from "./StepB.svelte";
  import { outerSeen, twoTabs } from "./nested-fixture";

  const outer = usePathContext();
  outerSeen.stored = () => outer.snapshot?.data.inner;
  outerSeen.isDirty = () => outer.snapshot?.isDirty;
</script>

<PathShell
  path={twoTabs}
  restoreKey="inner"
  initialData={{ city: "Fresh" }}
  labels={{ next: "InnerNext" }}
  steps={{ "inner:inner-a": CityStep, "inner:inner-b": StepB }}
/>
