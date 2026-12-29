<script lang="ts">
  import PathShell from "../../src/PathShell.svelte";
  import DetailsStep from "./DetailsStep.svelte";
  import ProductStep from "./ProductStep.svelte";
  import { detailsPath } from "./nested-fixture";
</script>

<PathShell
  path={detailsPath}
  restoreKey="details"
  initialData={{ name: "Ted" }}
  labels={{ next: "InnerNext" }}
  steps={{ "details:form": DetailsStep, "product:sku": ProductStep }}
/>
