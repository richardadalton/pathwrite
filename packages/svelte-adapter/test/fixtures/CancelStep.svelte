<script lang="ts">
  // A step for the shared confirm-cancel tests: its own Cancel button, and a
  // decoy with the class a shell nested in the step would give its Cancel.
  import { usePathContext } from "../../src/index.svelte";

  let { stepKey }: { stepKey: string } = $props();
  const { cancel } = usePathContext();
</script>

<div data-pw-step={stepKey}>
  <button type="button" onclick={() => cancel()}>STEP CANCEL</button>
  <button type="button" class="pw-shell__btn--cancel">DECOY</button>
</div>
