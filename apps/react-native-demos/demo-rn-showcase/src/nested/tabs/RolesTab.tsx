import React from "react";
import { View, Text, StyleSheet } from "react-native";
import { usePathContext } from "@daltonr/pathwrite-react-native";
import type { EmployeeDetails } from "../employee-details";
import { SwitchField, TextField } from "../fields";
import { TabBar } from "./TabBar";

const PERMISSIONS = [
  { key: "permAdmin", label: "Admin Access", hint: "Full system administration" },
  { key: "permDev", label: "Developer Access", hint: "Code repositories & CI/CD pipelines" },
  { key: "permHR", label: "HR Access", hint: "Personnel records & payroll" },
  { key: "permFinance", label: "Finance Access", hint: "Accounting & expense systems" },
] as const;

export function RolesTab() {
  const { snapshot, setData, showErrors } = usePathContext<EmployeeDetails>();
  const data = snapshot.data;
  const errors = showErrors ? snapshot.fieldErrors : {};

  return (
    <View>
      <TabBar />
      <View style={styles.fields}>
        <TextField
          label="Job Title"
          required
          value={data.jobTitle}
          onChangeText={(text) => setData("jobTitle", text)}
          placeholder="e.g. Senior Software Engineer"
          error={errors.jobTitle}
        />
        <Text style={styles.section}>System Permissions</Text>
        {PERMISSIONS.map(({ key, label, hint }) => (
          <SwitchField
            key={key}
            label={label}
            hint={hint}
            value={data[key] === "yes"}
            onChange={(on) => setData(key, on ? "yes" : "no")}
          />
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  fields: { gap: 16 },
  section: { fontSize: 13, fontWeight: "700", color: "#6b7280" },
});
