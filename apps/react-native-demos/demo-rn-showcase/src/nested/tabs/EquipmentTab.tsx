import React from "react";
import { View, StyleSheet } from "react-native";
import { usePathContext } from "@daltonr/pathwrite-react-native";
import type { EmployeeDetails } from "../employee-details";
import { LAPTOP_TYPES } from "../employee-details";
import { ChoiceField, SwitchField, TextField } from "../fields";
import { TabBar } from "./TabBar";

export function EquipmentTab() {
  const { snapshot, setData } = usePathContext<EmployeeDetails>();
  const data = snapshot.data;

  return (
    <View>
      <TabBar />
      <View style={styles.fields}>
        <ChoiceField
          label="Laptop"
          options={LAPTOP_TYPES}
          value={data.laptopType}
          onChange={(value) => setData("laptopType", value)}
        />
        <SwitchField
          label="Mobile Phone"
          hint="Provide a company phone"
          value={data.needsPhone === "yes"}
          onChange={(on) => setData("needsPhone", on ? "yes" : "no")}
        />
        <SwitchField
          label="Access Card"
          hint="Issue an access card"
          value={data.needsAccessCard === "yes"}
          onChange={(on) => setData("needsAccessCard", on ? "yes" : "no")}
        />
        <TextField
          label="Other Equipment"
          value={data.otherEquipment}
          onChangeText={(text) => setData("otherEquipment", text)}
          placeholder="e.g. standing desk, external monitor…"
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({ fields: { gap: 16 } });
