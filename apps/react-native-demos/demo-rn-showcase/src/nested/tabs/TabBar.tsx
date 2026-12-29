import React from "react";
import { View, Text, TouchableOpacity, StyleSheet } from "react-native";
import { usePathContext } from "@daltonr/pathwrite-react-native";
import type { EmployeeDetails } from "../employee-details";

/**
 * Tab bar rendered at the top of each inner step component.
 * Calls `usePathContext()` to get the INNER path's context,
 * then uses `goToStep` to switch between tabs freely.
 */
export function TabBar() {
  const { snapshot, goToStep } = usePathContext<EmployeeDetails>();

  return (
    <View style={styles.bar} accessibilityRole="tablist">
      {snapshot.steps.map((step) => {
        const selected = step.status === "current";
        return (
          <TouchableOpacity
            key={step.id}
            style={[styles.tab, selected && styles.tabOn]}
            onPress={() => goToStep(step.id)}
            accessibilityRole="tab"
            aria-selected={selected}
          >
            <Text style={[styles.text, selected && styles.textOn]}>{step.title}</Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: "row", borderBottomWidth: 1, borderBottomColor: "#e5e7eb", marginBottom: 16 },
  tab: {
    flexGrow: 1,
    alignItems: "center",
    paddingVertical: 12,
    paddingHorizontal: 4,
    borderBottomWidth: 2,
    borderBottomColor: "transparent",
  },
  tabOn: { borderBottomColor: "#6366f1" },
  text: { fontSize: 13, fontWeight: "600", color: "#6b7280" },
  textOn: { color: "#4338ca" },
});
