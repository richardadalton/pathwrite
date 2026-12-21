/**
 * The React Native PathShell on real React Native primitives, through React
 * Native's Jest preset (see jest.config.cjs). Run by Jest, not Vitest.
 */
import { describe, expect, it } from "@jest/globals";
import { render, screen, userEvent } from "@testing-library/react-native";
import type { PathDefinition } from "@daltonr/pathwrite-core";
import { Text } from "react-native";
import { PathShell } from "../src/index";

const path: PathDefinition = { id: "p", steps: [{ id: "a" }, { id: "b" }] };
const steps = { "p:a": <Text>Content A</Text>, "p:b": <Text>Content B</Text> };

describe("PathShell on real React Native", () => {
  it("renders React Native's own host components, not the Vitest stub's DOM elements", () => {
    render(<PathShell path={path} steps={steps} />);
    const types = new Set(screen.root.findAll(() => true).map((n: { type: unknown }) => String(n.type)));
    expect(types.has("View")).toBe(true);
    expect(types.has("Text")).toBe(true);
    for (const dom of ["div", "span", "button"]) expect(types.has(dom)).toBe(false);
  });

  it("renders the first step and moves on when Next is pressed", async () => {
    render(<PathShell path={path} steps={steps} />);
    expect(await screen.findByText("Content A")).toBeTruthy();
    await userEvent.press(screen.getByRole("button", { name: /Next/ }));
    expect(await screen.findByText("Content B")).toBeTruthy();
  });
});
