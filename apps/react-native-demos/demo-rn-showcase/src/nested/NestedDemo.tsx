import React from "react";
import { ScrollView, StyleSheet, View, Text, TouchableOpacity } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { PathShell, usePathContext } from "@daltonr/pathwrite-react-native";
import { employeeOnboardingPath, ONBOARDING_INITIAL } from "./onboarding";
import type { OnboardingData } from "./onboarding";
import { EnterNameStep } from "./EnterNameStep";
import { EmployeeDetailsStep } from "./EmployeeDetailsStep";
import { ConfirmStep } from "./ConfirmStep";
import { Summary } from "./Summary";

interface Props {
  onBack: () => void;
}

function Completed() {
  const { snapshot, restart } = usePathContext<OnboardingData>();
  return (
    <ScrollView style={styles.completed} contentContainerStyle={styles.completedContent}>
      <Text style={styles.completedTitle}>Onboarding Complete!</Text>
      <Text style={styles.completedBody}>{snapshot.data.employeeName} has been onboarded.</Text>
      <Summary data={snapshot.data} />
      <TouchableOpacity style={styles.again} onPress={() => restart()} accessibilityRole="button">
        <Text style={styles.againText}>Onboard Another</Text>
      </TouchableOpacity>
    </ScrollView>
  );
}

export function NestedDemo({ onBack }: Props) {
  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.header}>
        <TouchableOpacity onPress={onBack} style={styles.backBtn}>
          <Text style={styles.backText}>‹ Back</Text>
        </TouchableOpacity>
        <View style={styles.headerText}>
          <Text style={styles.headerTitle}>Employee Onboarding</Text>
          <Text style={styles.headerSub}>nested PathShell · tabs · restoreKey · validateWhen</Text>
        </View>
      </View>

      <View style={styles.card}>
        <PathShell
          path={employeeOnboardingPath}
          initialData={ONBOARDING_INITIAL}
          labels={{ complete: "Complete" }}
          validationDisplay="inline"
          onCancel={onBack}
          completionContent={<Completed />}
          steps={{
            "employee-onboarding:enter-name": <EnterNameStep />,
            "employee-onboarding:employee-details": <EmployeeDetailsStep />,
            "employee-onboarding:confirm": <ConfirmStep />,
          }}
        />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: "#f5f3ff" },
  header: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  backBtn: { paddingVertical: 4, paddingRight: 8 },
  backText: { fontSize: 18, color: "#4f46e5", fontWeight: "600" },
  headerText: { flex: 1 },
  headerTitle: { fontSize: 20, fontWeight: "800", color: "#4f46e5", letterSpacing: -0.5 },
  headerSub: { fontSize: 12, color: "#6b7280", marginTop: 1 },
  card: {
    flex: 1,
    marginHorizontal: 16,
    marginBottom: 16,
    borderRadius: 16,
    backgroundColor: "#ffffff",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 12,
    elevation: 4,
    overflow: "hidden",
  },
  completed: { flex: 1 },
  completedContent: { padding: 20, gap: 12, alignItems: "center" },
  completedTitle: { fontSize: 20, fontWeight: "700", color: "#111827" },
  completedBody: { fontSize: 14, color: "#6b7280" },
  again: { backgroundColor: "#6366f1", borderRadius: 8, paddingHorizontal: 20, paddingVertical: 12 },
  againText: { color: "#ffffff", fontSize: 15, fontWeight: "600" },
});
