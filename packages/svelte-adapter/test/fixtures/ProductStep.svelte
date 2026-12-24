<script lang="ts">
  import { usePathContext } from "../../src/index.svelte";

  const ctx = usePathContext();
</script>

<div>Product {String(ctx.snapshot?.data.sku)}</div>
