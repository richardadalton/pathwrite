import React from "react";
import { View, Text, StyleSheet } from "react-native";
import type { OnboardingData } from "./onboarding";
import { DETAILS_INITIAL, LAPTOP_TYPES } from "./employee-details";

const yesNo = (value: string) => (value === "yes" ? "Yes" : "No");

/** Everything entered, on the confirmation step and again once the path is complete. */
export function Summary({ data }: { data: OnboardingData }) {
  // What restoreKey keeps in the outer data: the inner path's own data.
  const d = data.details?.data ?? DETAILS_INITIAL;
  const permissions = [
    d.permAdmin === "yes" && "Admin",
    d.permDev === "yes" && "Developer",
    d.permHR === "yes" && "HR",
    d.permFinance === "yes" && "Finance",
  ].filter(Boolean);

  const sections: { title: string; rows: [string, string][] }[] = [
    {
      title: "Personal",
      rows: [
        ["Name", `${d.firstName} ${d.lastName}`.trim()],
        ["Date of Birth", d.dateOfBirth],
        ["Phone", d.phone],
        ["Email", d.personalEmail],
      ],
    },
    {
      title: "Department",
      rows: [
        ["Department", d.department],
        ["Manager", d.manager],
        ["Office", d.office],
        ["Start Date", d.startDate],
      ],
    },
    {
      title: "Equipment",
      rows: [
        ["Laptop", LAPTOP_TYPES.find((l) => l.value === d.laptopType)?.label ?? d.laptopType],
        ["Phone", yesNo(d.needsPhone)],
        ["Access Card", yesNo(d.needsAccessCard)],
        ["Other", d.otherEquipment],
      ],
    },
    {
      title: "Roles",
      rows: [
        ["Job Title", d.jobTitle],
        ["Permissions", permissions.join(", ") || "None"],
      ],
    },
  ];

  return (
    <View style={styles.container}>
      {sections.map(({ title, rows }) => (
        <View key={title} style={styles.section}>
          <Text style={styles.title}>{title}</Text>
          {rows
            .filter(([, value]) => value)
            .map(([key, value]) => (
              <View key={key} style={styles.row}>
                <Text style={styles.key}>{key}</Text>
                <Text style={styles.value}>{value}</Text>
              </View>
            ))}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: 12, alignSelf: "stretch" },
  section: { borderWidth: 1, borderColor: "#e5e7eb", borderRadius: 10, padding: 14, gap: 8 },
  title: { fontSize: 13, fontWeight: "700", color: "#4338ca" },
  row: { flexDirection: "row", gap: 8 },
  key: { width: 100, fontSize: 13, color: "#6b7280" },
  value: { flex: 1, fontSize: 13, color: "#1f2937" },
});
