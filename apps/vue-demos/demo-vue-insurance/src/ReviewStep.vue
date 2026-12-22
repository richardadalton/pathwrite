<script setup lang="ts">
import { computed } from "vue";
import { usePathContext } from "@daltonr/pathwrite-vue";
import type { PathData } from "@daltonr/pathwrite-vue";

// A step designed by hand, beside the generated ones.
const { snapshot, goToStepChecked } = usePathContext();
const data = computed(() => snapshot.value.data);
const list = (key: string) => (data.value[key] ?? []) as PathData[];
</script>

<template>
  <div class="review">
    <p>
      A <strong>{{ data.incidentType }}</strong> at {{ data.incidentPlace }} on {{ data.incidentDate }}.
      <button type="button" @click="goToStepChecked('incident')">Change</button>
    </p>
    <p v-if="data.incidentType === 'collision' && list('vehicles').length">
      Other vehicles:
      {{
        list("vehicles")
          .map((vehicle) => vehicle.description)
          .join(", ")
      }}
    </p>
    <p v-if="data.anyoneHurt === 'yes'">
      Hurt:
      {{
        list("injured")
          .map((person) => person.person)
          .join(", ")
      }}
    </p>
    <p v-if="snapshot.fieldWarnings.incidentDate" class="warning">
      {{ snapshot.fieldWarnings.incidentDate }}
    </p>
  </div>
</template>
