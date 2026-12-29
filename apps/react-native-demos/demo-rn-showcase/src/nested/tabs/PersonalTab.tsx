import React from "react";
import { View, StyleSheet } from "react-native";
import { usePathContext } from "@daltonr/pathwrite-react-native";
import type { EmployeeDetails } from "../employee-details";
import { TextField } from "../fields";
import { TabBar } from "./TabBar";

export function PersonalTab() {
  const { snapshot, setData, showErrors } = usePathContext<EmployeeDetails>();
  const data = snapshot.data;
  const errors = showErrors ? snapshot.fieldErrors : {};

  return (
    <View>
      <TabBar />
      <View style={styles.fields}>
        <TextField
          label="First Name"
          required
          value={data.firstName}
          onChangeText={(text) => setData("firstName", text)}
          placeholder="Jane"
          autoCapitalize="words"
          error={errors.firstName}
        />
        <TextField
          label="Last Name"
          required
          value={data.lastName}
          onChangeText={(text) => setData("lastName", text)}
          placeholder="Smith"
          autoCapitalize="words"
          error={errors.lastName}
        />
        <TextField
          label="Date of Birth"
          value={data.dateOfBirth}
          onChangeText={(text) => setData("dateOfBirth", text)}
          placeholder="YYYY-MM-DD"
          keyboardType="numbers-and-punctuation"
        />
        <TextField
          label="Phone Number"
          value={data.phone}
          onChangeText={(text) => setData("phone", text)}
          placeholder="+353 86 123 4567"
          keyboardType="phone-pad"
        />
        <TextField
          label="Personal Email"
          value={data.personalEmail}
          onChangeText={(text) => setData("personalEmail", text)}
          placeholder="jane@personal.com"
          keyboardType="email-address"
          autoCapitalize="none"
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({ fields: { gap: 16 } });
