import React from "react";
import { View, Text, StyleSheet } from "react-native";
import { usePathContext } from "@daltonr/pathwrite-react-native";
import type { OnboardingData } from "./onboarding";
import { Summary } from "./Summary";

export function ConfirmStep() {
  const { snapshot } = usePathContext<OnboardingData>();

  return (
    <View style={styles.container}>
      <Text style={styles.intro}>
        Review the details for {snapshot.data.employeeName}. Press Previous to change them: the tabs come back
        as you left them.
      </Text>
      <Summary data={snapshot.data} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: 16 },
  intro: { fontSize: 14, color: "#6b7280", lineHeight: 20 },
});
