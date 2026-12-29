<script setup lang="ts">
import { ref } from "vue";
import { PathShell } from "@daltonr/pathwrite-vue";
import type { PathDefinition } from "@daltonr/pathwrite-vue";
import { createClaimPath, demoPolicies } from "@daltonr/pathwrite-demo-workflow-insurance-claim";
import type { StepDescription } from "@daltonr/pathwrite-demo-workflow-insurance-claim";
import FieldsStep from "./FieldsStep.vue";
import ReviewStep from "./ReviewStep.vue";

const claim = createClaimPath(demoPolicies());
const outcome = ref<"" | "submitted" | "cancelled">("");

/** The slot name of every step the path describes, its choices and sub-paths included. */
function describedSteps(path: PathDefinition): string[] {
  return path.steps
    .flatMap((step) => ("select" in step ? step.steps : [step]))
    .flatMap((step) => {
      const { fields, subPaths = {} } = (step.meta ?? {}) as StepDescription;
      const inner = Object.values(subPaths).flatMap((subPath) => describedSteps(subPath.path));
      return fields ? [`${path.id}:${step.id}`, ...inner] : inner;
    });
}
const slots = [...new Set(describedSteps(claim))];
</script>

<template>
  <main class="page">
    <h1>Car insurance claim</h1>
    <p class="subtitle">
      A made-up insurer with three policies to try: 1001 is comprehensive, 1002 covers other people only, and
      the lookup for 1003 fails the first time.
    </p>

    <section v-if="outcome" class="result">
      <h2>{{ outcome === "submitted" ? "Claim submitted" : "Claim cancelled" }}</h2>
      <button type="button" @click="outcome = ''">Start again</button>
    </section>

    <PathShell
      v-else
      :path="claim"
      :labels="{ complete: 'Submit claim' }"
      validation-display="inline"
      @complete="outcome = 'submitted'"
      @cancel="outcome = 'cancelled'"
    >
      <template v-for="slot in slots" :key="slot" #[slot]><FieldsStep /></template>
      <template #insurance-claim:review><ReviewStep /></template>
    </PathShell>
  </main>
</template>
