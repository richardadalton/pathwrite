<script lang="ts">
  import { usePathContext } from "../../src/index.svelte";

  const ctx = usePathContext();
</script>

<div data-testid="show">{String(ctx.showErrors)}</div>
