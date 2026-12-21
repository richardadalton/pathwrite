<script lang="ts">
  // Step content for the shell safety property: renders the key it was made
  // for, so the property can see which step's content the shell chose.
  let { stepKey }: { stepKey: string } = $props();
</script>

<div data-pw-step={stepKey}>{stepKey}</div>
