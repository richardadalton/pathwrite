<script setup lang="ts">
import { computed } from "vue";
import { usePathContext } from "@daltonr/pathwrite-vue";
import type { PathData } from "@daltonr/pathwrite-vue";
import type { StepDescription, SubPathInfo } from "@daltonr/pathwrite-demo-workflow-insurance-claim";

// Renders any step from what the path says about its data.
const { snapshot, setData, showErrors, startSubPath } = usePathContext();
const step = computed(() => (snapshot.value.stepMeta ?? {}) as StepDescription);
const data = computed(() => snapshot.value.data);
const error = (name: string) => (showErrors.value ? snapshot.value.fieldErrors[name] : undefined);

/** What a sub-path can change: everything its `edit` returns, in order. */
const itemsOf = (subPath: SubPathInfo) => {
  const items: PathData[] = [];
  let item: PathData | undefined;
  while ((item = subPath.edit?.(data.value, items.length + 1))) items.push(item);
  return items;
};
const capitalised = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const summary = (item: PathData) => Object.values(item).slice(0, 2).join(", ");
</script>

<template>
  <div class="fields">
    <label v-for="(field, name) in step.fields" :key="name" class="field">
      <span>{{ field.label }}</span>
      <select
        v-if="field.options"
        :value="data[name] ?? ''"
        @change="setData(String(name), ($event.target as HTMLSelectElement).value)"
      >
        <option value="" disabled>Choose…</option>
        <option v-for="option in field.options" :key="option" :value="option">
          {{ capitalised(option) }}
        </option>
      </select>
      <input
        v-else
        :value="data[name] ?? ''"
        @input="setData(String(name), ($event.target as HTMLInputElement).value)"
      />
      <small v-if="field.hint">{{ field.hint }}</small>
      <small v-if="error(String(name))" class="error">{{ error(String(name)) }}</small>
      <small v-if="snapshot.fieldWarnings[name]" class="warning">{{ snapshot.fieldWarnings[name] }}</small>
    </label>

    <div v-for="(subPath, name) in step.subPaths" :key="name" class="sub-path">
      <template v-if="subPath.edit">
        <button
          v-for="(item, index) in itemsOf(subPath)"
          :key="index"
          type="button"
          @click="startSubPath(subPath.path, { ...item }, { item: index + 1 })"
        >
          {{ subPath.label }}: {{ summary(item) }}
        </button>
      </template>
      <button v-else type="button" @click="startSubPath(subPath.path)">
        {{ subPath.label }}
      </button>
    </div>
  </div>
</template>
