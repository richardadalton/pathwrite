<script lang="ts">
  import type { RestoreKeyValue } from "@daltonr/pathwrite-core";
  import { usePathContext } from "../../src/index.svelte";

  const ctx = usePathContext();
  const stored = $derived(ctx.snapshot?.data.details as RestoreKeyValue | undefined);
</script>

<div>After {JSON.stringify(stored?.data)}</div>
