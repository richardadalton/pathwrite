# Conversation adapter (experimental, not published)

Connects a language model to a `PathEngine`, as the other adapters connect a UI.

```ts
await act(engine, input, options); // run one tool call
view(engine, options); // the snapshot as plain data, to send back
await submit(engine); // the person's own Submit button
```

`toolSchema` and `toolInstructions` describe the tool to the model. A host connects them, over MCP or an API.

A form has a component for each step. Here, a step needs a description instead: its fields and sub-paths, from the
step's `meta` or from `options.steps`, and its `purpose`, which belongs in `options.steps` because it is advice for a
conversation.

Set `jumps: true` only for a path that checks itself at the end: a jump checks only the step being left.
