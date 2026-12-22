<script lang="ts">
  import { usePathContext } from "../../src/index.svelte";

  const ctx = usePathContext();
</script>

<div class="city">Inner Content A {String(ctx.snapshot?.data.city)}</div>
