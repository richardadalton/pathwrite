# 14. The same path as a form and as a conversation

Pathwrite calls itself *headless*: the engine knows nothing about screens. The six adapters don't prove much, because a React form and a Vue form are still both forms. This last chapter has better evidence. A car insurance claim is run by a web form and by an AI assistant in conversation, from the same definition, and the definition can't tell which is which.

## The claim

`apps/shared-workflows/demo-workflow-insurance-claim` is a package with no user interface at all. It uses nearly everything in this book: skipped steps, a choice between four kinds of incident, sub-paths for each vehicle and each injured person, and a guard that calls a (pretend) policy service that sometimes fails.

One addition makes it usable by something that has never seen it. Each step describes its data in `meta`, which the engine carries around without looking at:

```source apps/shared-workflows/demo-workflow-insurance-claim/src/claim-path.ts FieldInfo
```

```source apps/shared-workflows/demo-workflow-insurance-claim/src/claim-path.ts SubPathInfo
```

The descriptions say what the data *is*, and never how to ask for it. "Text box" would be no use to a conversation.

## As a form

The Vue version has two step components. One was designed by hand, for the review at the end. The other draws every other step in the claim from its description. The shell needs a slot for each, and the app gets the list from the path:

```source apps/vue-demos/demo-vue-insurance/src/App.vue describedSteps
```

It goes through choices and into sub-paths, collecting keys. Add a step to the claim and the form gains a page.

## As a conversation

An AI model can be given *tools*: functions it may call, each with a description and a list of inputs. The conversation adapter provides one. The model calls it with some answers and a direction to move, and gets back the state of the path. That's all an adapter has ever done, with calls in the place of clicks.

```source apps/conversation-adapter/src/index.ts ToolInput
```

Reading is the snapshot, as plain data:

```source apps/conversation-adapter/src/index.ts view
```

And acting is the engine's own methods:

```source apps/conversation-adapter/src/index.ts act
```

There are no insurance rules here, and no copies of the engine's. What the function checks for itself is only what a form would make impossible anyway. On a page you can't fill in a box that isn't there, or press a button that isn't shown. A model can try, so it's told no.

The refusals are ordinary sentences, because the reader is a model that will have to explain them to somebody.

Here are both together, with no model, just the calls it might make:

```example claim-conversation
```

The path refused a policy that doesn't exist, and gave its reason. Then it accepted a real one, and refused a theft claim because that policy covers only damage to others. A form shows those sentences in red, and an assistant says them. Either way, the decision was made in the definition.

This is the reason to put an engine between a model and your business. A model is good at understanding *"some fella drove into the back of me outside Tesco"*. It isn't something you'd trust to remember, every time, that a third-party policy doesn't cover theft. Here it doesn't have to. It can't talk its way past a rule, because the engine is what decides.

## Submitting

One action isn't offered to the model at all:

```source apps/conversation-adapter/src/index.ts submit
```

This is called by a button that the person presses, on a page that shows the answers. The model can fill in a claim, but only the person can send it.

## Checking everything at the end

A step's rules are checked when the user leaves it. That leaves two ways to reach the last step with something unfinished: jumping over a step, or changing an answer that an already finished step depended on. In a conversation both are common, because people correct themselves.

The claim deals with it by wrapping its last step in a guard that asks every other step again:

```source apps/shared-workflows/demo-workflow-insurance-claim/src/claim-path.ts checkedAtTheEnd
```

It works, and it's honest about being ordinary Pathwrite. But look at what it had to do: leave out skipped steps, find the chosen step in a choice, and use `canMoveNext` or else `fieldErrors`. Those are the engine's own rules, written again outside it. Whenever a definition has to do the engine's work, the engine is probably missing something, and checking the whole path before it completes is a good candidate for a future version.

## Connecting it to Claude

The last piece, `apps/claude-connector`, is a small web server that offers the tool to Claude using a standard called MCP. It holds one engine for each conversation, passes calls to `act` and returns `view`. It also serves the page with the Submit button. A second workflow in the same server, a job application, was written for forms long before any of this, and works without being changed. Its field descriptions are supplied by the server.

## The end

If you've read this far, you've seen every important part of Pathwrite. The engine holds one committed state. A navigation works on a copy, and either replaces that state in one go or changes nothing. Everything else, whether it's a form, a saved record or a conversation, watches the state and calls the same few methods.

The parts that didn't explain easily are written down too, and they're the next things to improve.
