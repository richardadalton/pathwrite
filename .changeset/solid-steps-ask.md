---
"@daltonr/pathwrite-solid": minor
---

**Breaking (Solid): a step's render function no longer receives the snapshot.** Read it in the step with `usePathContext()`, as in every other adapter. A step that changes data needed that already, and it types `data` for you.

```tsx
// Before
steps={{ "signup:details": (snap) => <DetailsStep snapshot={snap} /> }}
const data = () => props.snapshot.data as SignupData;

// After
steps={{ "signup:details": () => <DetailsStep /> }}
const { snapshot } = usePathContext<SignupData>();
const data = () => snapshot().data;
```

`renderHeader`, `renderFooter` and `completionContent` still receive it.
