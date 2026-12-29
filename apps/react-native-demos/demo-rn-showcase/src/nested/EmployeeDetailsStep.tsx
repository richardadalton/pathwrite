import React from "react";
import { View, Text, StyleSheet } from "react-native";
import { PathShell, usePathContext } from "@daltonr/pathwrite-react-native";
import { employeeDetailsPath, DETAILS_INITIAL } from "./employee-details";
import type { OnboardingData } from "./onboarding";
import { PersonalTab } from "./tabs/PersonalTab";
import { DepartmentTab } from "./tabs/DepartmentTab";
import { EquipmentTab } from "./tabs/EquipmentTab";
import { RolesTab } from "./tabs/RolesTab";

export function EmployeeDetailsStep() {
  const { snapshot, showErrors } = usePathContext<OnboardingData>();
  const missing = showErrors ? snapshot.fieldErrors._ : undefined;

  return (
    <View style={styles.container}>
      <Text style={styles.intro}>
        Fill in details for <Text style={styles.name}>{snapshot.data.employeeName}</Text>. Switch between tabs
        freely: data is saved as you type.
      </Text>
      {missing && (
        <Text style={styles.missing} accessibilityLiveRegion="polite">
          {missing}
        </Text>
      )}

      {/* The outer shell already scrolls, so the inner one must not. */}
      <PathShell
        path={employeeDetailsPath}
        initialData={DETAILS_INITIAL}
        restoreKey="details"
        layout="tabs"
        validateWhen={snapshot.hasAttemptedNext}
        validationDisplay="inline"
        disableBodyScroll
        style={styles.inner}
        steps={{
          "employee-details:personal": <PersonalTab />,
          "employee-details:department": <DepartmentTab />,
          "employee-details:equipment": <EquipmentTab />,
          "employee-details:roles": <RolesTab />,
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: 12 },
  // Both shells pad their content by 20. Once is enough on a phone.
  inner: { marginHorizontal: -20 },
  intro: { fontSize: 14, color: "#6b7280", lineHeight: 20 },
  name: { fontWeight: "700", color: "#111827" },
  missing: {
    fontSize: 13,
    lineHeight: 18,
    color: "#991b1b",
    backgroundColor: "#fef2f2",
    borderRadius: 8,
    padding: 12,
  },
});
