# Insurance claim (Vue)

The same workflow package that `apps/claude-connector` runs as a conversation, here as a form.

The path describes its data in each step's `meta`: labels, hints, allowed values and sub-paths. `FieldsStep.vue` renders
any step from that, and `ReviewStep.vue` shows that a step can still be a component of its own.

Run it with `npm run demo:vue:insurance` from the repo root.
