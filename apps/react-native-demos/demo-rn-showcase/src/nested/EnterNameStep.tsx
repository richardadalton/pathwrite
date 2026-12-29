import React from "react";
import { View, Text, StyleSheet } from "react-native";
import { usePathContext } from "@daltonr/pathwrite-react-native";
import type { OnboardingData } from "./onboarding";
import { TextField } from "./fields";

export function EnterNameStep() {
  const { snapshot, setData, showErrors } = usePathContext<OnboardingData>();
  const errors = showErrors ? snapshot.fieldErrors : {};

  return (
    <View style={styles.container}>
      <Text style={styles.intro}>Enter the new employee's full name to begin their onboarding record.</Text>
      <TextField
        label="Full Name"
        required
        value={snapshot.data.employeeName}
        onChangeText={(text) => setData("employeeName", text)}
        placeholder="e.g. Jane Smith"
        autoCapitalize="words"
        error={errors.employeeName}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: 16 },
  intro: { fontSize: 14, color: "#6b7280", lineHeight: 20 },
});
