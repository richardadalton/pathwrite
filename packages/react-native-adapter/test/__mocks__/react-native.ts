/**
 * Minimal react-native stub for vitest / jsdom tests.
 *
 * Hook tests (usePath, usePathContext, PathProvider) use only React core APIs.
 * PathShell tests render the shell through these stubs: each primitive maps to
 * a plain DOM element and forwards the props the tests assert on — `testID`
 * becomes `data-testid`, `Pressable`'s `disabled` / `onPress` become the
 * button's `disabled` / `onClick`. Layout, styling and keyboard behaviour are
 * not modelled.
 *
 * Where it differs from React Native. Checked against the real runtime by
 * path-shell.native.test.tsx (Jest, React Native's preset); see
 * docs/proposals/real-react-native.md.
 *
 * - Text: a bare string outside `<Text>` renders here, and throws on React
 *   Native. Only the real suite checks this.
 * - ActivityIndicator renders nothing, so the busy spinner is never seen here.
 * - Platform.OS is always "ios", as it is under React Native's Jest preset:
 *   no suite exercises an Android branch.
 * - Accessibility props become ARIA attributes, and only on accessibility
 *   elements, as React Native applies them (see domProps). Announcements are
 *   not modelled by either suite: `accessibilityLiveRegion` is Android-only,
 *   and nothing here or in the real suite shows what VoiceOver announces
 *   when a panel appears.
 * - Pressable is a <button>: `disabled` blocks a click as it blocks a real
 *   press. The two agree on every shell test that presses.
 * - StyleSheet returns styles unchanged, and View, ScrollView and
 *   KeyboardAvoidingView are <div>s: layout is not modelled.
 */

import { createElement, forwardRef } from "react";

const noop = (..._args: any[]) => null;

/**
 * Maps the accessibility props to their closest ARIA equivalents so tests can
 * assert them. React Native hands these to the platform accessibility APIs
 * rather than to the DOM, so this is an approximation — but asserting the props
 * are set at all is the point: the shell shipped with none of them, and screen
 * readers announced every control as static text.
 *
 * As in React Native, role, label, hint, state and value apply only to an
 * accessibility element: a component that is accessible by default
 * (`Pressable`, `Text`, `TextInput`) or any view with `accessible`. On a plain
 * `View` React Native ignores them, so the stub drops them too. It used to map
 * them regardless, which let a progress bar and step labels that no screen
 * reader would announce pass every test here (found by the real-React-Native
 * suite, path-shell.native.test.tsx). `accessibilityLiveRegion` applies to any
 * view, so it is always mapped.
 */
const domProps = (props: Parameters<typeof a11yProps>[0], accessibleByDefault = false) => {
  const element = props.accessible ?? accessibleByDefault;
  return {
    "data-testid": props.testID,
    ...(props.accessibilityLiveRegion ? { "aria-live": props.accessibilityLiveRegion } : {}),
    ...(element ? a11yProps(props) : {}),
  };
};

const a11yProps = (props: any) => ({
  ...(props.accessibilityRole ? { role: props.accessibilityRole } : {}),
  ...(props.accessibilityLabel ? { "aria-label": props.accessibilityLabel } : {}),
  ...(props.accessibilityHint ? { "aria-description": props.accessibilityHint } : {}),
  ...(props.accessibilityState?.disabled !== undefined
    ? { "aria-disabled": String(!!props.accessibilityState.disabled) }
    : {}),
  ...(props.accessibilityState?.busy !== undefined
    ? { "aria-busy": String(!!props.accessibilityState.busy) }
    : {}),
  ...(props.accessibilityValue?.now !== undefined
    ? {
        "aria-valuenow": String(props.accessibilityValue.now),
        "aria-valuemin": String(props.accessibilityValue.min ?? 0),
        "aria-valuemax": String(props.accessibilityValue.max ?? 100),
      }
    : {}),
  ...(props.accessibilityValue?.text ? { "aria-valuetext": props.accessibilityValue.text } : {}),
});

// Takes a ref, as the real one does, and is a type as well as a component.
// `onLayout` never fires here: there is no layout.
export interface View {
  measureInWindow(callback: (x: number, y: number, width: number, height: number) => void): void;
}
export const View = forwardRef<View, any>((props, ref) =>
  createElement("div", { ...domProps(props), ref: ref as any }, props.children)
);
export const Text = (props: any) => createElement("span", domProps(props, true), props.children);
export const Pressable = (props: any) =>
  createElement(
    "button",
    { ...domProps(props, true), type: "button", onClick: props.onPress, disabled: !!props.disabled },
    props.children
  );
export const ScrollView = (props: any) => createElement("div", domProps(props), props.children);
export const KeyboardAvoidingView = (props: any) => createElement("div", domProps(props), props.children);
export const TextInput = (props: {
  value?: string;
  onChangeText?: (text: string) => void;
  placeholder?: string;
  testID?: string;
  [k: string]: unknown;
}) =>
  createElement("input", {
    ...domProps(props, true),
    value: props.value ?? "",
    onChange: (e: any) => props.onChangeText?.(e.target.value),
    placeholder: props.placeholder,
  });
export const ActivityIndicator = noop;

export const AccessibilityInfo = {
  announceForAccessibility: (_message: string) => {},
  announceForAccessibilityWithOptions: (_message: string, _options: { queue?: boolean }) => {},
};

export const Platform = {
  OS: "ios" as "ios" | "android",
  select: <T>(spec: Record<string, T>): T | undefined => spec.ios ?? spec.default,
};

export const StyleSheet = {
  create: <T extends Record<string, any>>(styles: T): T => styles,
  flatten: (style: any) => style,
  hairlineWidth: 1,
};

export type StyleProp<T> = T | null | undefined;
export type ViewStyle = Record<string, unknown>;
export type TextStyle = Record<string, unknown>;
