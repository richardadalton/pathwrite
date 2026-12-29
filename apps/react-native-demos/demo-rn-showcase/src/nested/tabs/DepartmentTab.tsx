import React from "react";
import { View, StyleSheet } from "react-native";
import { usePathContext } from "@daltonr/pathwrite-react-native";
import type { EmployeeDetails } from "../employee-details";
import { DEPARTMENTS, OFFICES } from "../employee-details";
import { ChoiceField, TextField } from "../fields";
import { TabBar } from "./TabBar";

const asOptions = (values: string[]) => values.map((value) => ({ value, label: value }));

export function DepartmentTab() {
  const { snapshot, setData, showErrors } = usePathContext<EmployeeDetails>();
  const data = snapshot.data;
  const errors = showErrors ? snapshot.fieldErrors : {};

  return (
    <View>
      <TabBar />
      <View style={styles.fields}>
        <ChoiceField
          label="Department"
          required
          options={asOptions(DEPARTMENTS)}
          value={data.department}
          onChange={(value) => setData("department", value)}
          error={errors.department}
        />
        <TextField
          label="Reporting Manager"
          value={data.manager}
          onChangeText={(text) => setData("manager", text)}
          placeholder="e.g. John Murphy"
          autoCapitalize="words"
        />
        <ChoiceField
          label="Office Location"
          options={asOptions(OFFICES)}
          value={data.office}
          onChange={(value) => setData("office", value)}
        />
        <TextField
          label="Start Date"
          value={data.startDate}
          onChangeText={(text) => setData("startDate", text)}
          placeholder="YYYY-MM-DD"
          keyboardType="numbers-and-punctuation"
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({ fields: { gap: 16 } });
