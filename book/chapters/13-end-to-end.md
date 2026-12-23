# 13. Three demos, end to end

The earlier chapters took the machine apart. This one runs it. Each of these is a demo in the repository, in React here, and each uses one of the ways to build something bigger than a list of steps.

They're easy to confuse, so here is when to use which:

| Use | When |
|---|---|
| A **StepChoice** | One step has several versions, and the data says which to show |
| A **sub-path** | The user goes off to do a small task, perhaps many times, and comes back with a result |
| A **nested shell** | One step is big enough to be a flow of its own, on the same page |

## An approval: sub-paths

`demo-react-subwizard`. Somebody writes a document and picks approvers. Each approver then reviews it in a small wizard of their own. The number of approvers isn't known in advance, so they can't be steps.

The small wizard is an ordinary path:

```source apps/react-demos/demo-react-subwizard/src/approval.ts approvalSubPath
```

It's started by a button in the "Awaiting approvals" step:

```source apps/react-demos/demo-react-subwizard/src/ApprovalReviewStep.tsx ApprovalReviewStep
from: function launchReview
to: startSubPath(
```

The second argument is the data the sub-path begins with. A sub-path can't see its parent's data, so what it needs is handed to it. The third is a note to the parent, and it's returned untouched when the sub-path ends. Without it, the parent would know that *a* review had finished, but not whose.

The parent collects the result:

```source apps/react-demos/demo-react-subwizard/src/approval.ts approvalWorkflowPath
from: onSubPathComplete(
to: };
```

Now follow one review through the engine:

1. `startSubPath` puts the parent on the stack and makes the sub-path the active path. The snapshot's `pathId` is now `approval`, so the shell draws `approval:view-document`. `rootProgress` still describes the parent, so its progress bar stays above.
2. The approver decides, and presses Next on the last step. The sub-path is finished.
3. The engine calls the parent step's `onSubPathComplete`, and merges what it returns into the parent's data. If the hook fails, nothing is committed, and the approver is still on their last step with an error to retry.
4. The parent becomes active again, on the step it never left.

The step that started it won't let the user past until everybody has answered, and that needs nothing new:

```source apps/react-demos/demo-react-subwizard/src/approval.ts approvalWorkflowPath
from: const pending = (data.approvers
to: };
```

The key `_` is for a message that belongs to the whole step and not to one field.

If the approver presses Back on their first step, the sub-path is cancelled and nothing is recorded. The parent didn't have to say so.

## An address: a StepChoice

`demo-react-stepchoice`. American and Irish addresses have different fields. The user sees one step called "Your Address" either way:

```source apps/react-demos/demo-react-stepchoice/src/address-path.ts addressPath
from: id: "address",
to: id: "address-us",
```

You could do this with two steps, each skipped for the other country. A choice says what you mean: there's always exactly one of them. The progress bar shows one step and never changes length.

The shell gives each version its own component, by its own id:

```source apps/react-demos/demo-react-stepchoice/src/App.tsx App
from: "address-form:country"
to: "address-form:confirm"
```

`select` runs when the step is entered, and the answer is kept until it's entered again. So if the user goes back, changes the country and presses Next, they get the other form. The first country's answers stay in the data, because the engine doesn't know that they no longer matter. If they'd be wrong to send, drop them when you submit.

## Onboarding: a shell inside a shell

`demo-react-nested`. The middle step of a three-step wizard is a set of four tabs. The tabs can be visited in any order, and the wizard's Next belongs to the wizard.

Two engines are running here, one for each shell. Neither knows about the other. The connection is a few props on the inner one:

```source apps/react-demos/demo-react-nested/src/EmployeeDetailsStep.tsx EmployeeDetailsStep
from: <PathShell
to: validationDisplay
```

- `layout="tabs"` takes away the inner shell's own progress bar and buttons. The tab bar is part of the demo, and calls `goToStep`.
- `restoreKey="details"` keeps the inner path's state in the outer path's data, under `details`.
- `validateWhen` passes on that the user has pressed the outer Next, so that the tabs show their errors too.

Because the inner data is in the outer data, the outer step can check it like anything else:

```source apps/react-demos/demo-react-nested/src/onboarding.ts employeeOnboardingPath
from: const d = data.details?.data;
to: };
```

Here is the same arrangement with the shells removed, leaving two engines and one subscription:

```example nested-engines
```

The first Next was refused by the outer path's rule. After the job title was typed in the inner path, the same rule allowed it. And when the user came back, the inner path was rebuilt on the tab they'd left.

Notice that the required fields are listed twice, once in the tabs and once in the outer step. The outer path can see the inner *data*, but it can't ask the inner path whether it's finished. That's the weak point of this arrangement. If you can, share one function between them.

Chapter 10 has two warnings about `restoreKey` that apply here. This demo has no sub-paths in its tabs, so it's safe from the more serious one.

## What the three have in common

None of them adds anything to the engine. The wizard, the tabs, the approvals and the address are all steps with rules, moved through by the same seven or eight methods. When you're deciding how to build something, start with a plain list of steps with `shouldSkip`. Move to one of these when the list stops describing what the user is doing.
