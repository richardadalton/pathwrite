<script lang="ts">
  import { usePathContext } from "../../src/index.svelte";
  import { productPath } from "./nested-fixture";

  const ctx = usePathContext();
</script>

<div>Details {String(ctx.snapshot?.data.name)} {String(ctx.snapshot?.data.sku)}</div>
<button onclick={() => void ctx.startSubPath(productPath, { sku: "A1" })}>AddProduct</button>
