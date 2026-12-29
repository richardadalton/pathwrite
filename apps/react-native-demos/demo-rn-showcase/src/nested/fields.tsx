import React from "react";
import { View, Text, TextInput, TouchableOpacity, Switch, StyleSheet } from "react-native";
import type { TextInputProps } from "react-native";

function Label({ text, required }: { text: string; required?: boolean }) {
  return (
    <Text style={styles.label}>
      {text}{" "}
      {required ? <Text style={styles.required}>*</Text> : <Text style={styles.optional}>(optional)</Text>}
    </Text>
  );
}

interface TextFieldProps extends TextInputProps {
  label: string;
  required?: boolean;
  error?: string;
}

export function TextField({ label, required, error, ...input }: TextFieldProps) {
  return (
    <View style={styles.field}>
      <Label text={label} required={required} />
      <TextInput
        style={[styles.input, error ? styles.inputError : undefined]}
        placeholderTextColor="#9ca3af"
        accessibilityLabel={label}
        autoCorrect={false}
        {...input}
      />
      {error && <Text style={styles.error}>{error}</Text>}
    </View>
  );
}

interface ChoiceFieldProps {
  label: string;
  required?: boolean;
  error?: string;
  options: { value: string; label: string }[];
  value: string;
  onChange: (value: string) => void;
}

/** One of a few options, as a row of chips. The web demos use a select or radio buttons. */
export function ChoiceField({ label, required, error, options, value, onChange }: ChoiceFieldProps) {
  return (
    <View style={styles.field}>
      <Label text={label} required={required} />
      <View style={styles.chips} accessibilityRole="radiogroup" accessibilityLabel={label}>
        {options.map((option) => {
          const checked = option.value === value;
          return (
            <TouchableOpacity
              key={option.value}
              style={[styles.chip, checked && styles.chipOn]}
              onPress={() => onChange(option.value)}
              activeOpacity={0.7}
              accessibilityRole="radio"
              aria-checked={checked}
            >
              <Text style={[styles.chipText, checked && styles.chipTextOn]}>{option.label}</Text>
            </TouchableOpacity>
          );
        })}
      </View>
      {error && <Text style={styles.error}>{error}</Text>}
    </View>
  );
}

interface SwitchFieldProps {
  label: string;
  hint?: string;
  value: boolean;
  onChange: (value: boolean) => void;
}

export function SwitchField({ label, hint, value, onChange }: SwitchFieldProps) {
  return (
    <View style={styles.switchRow}>
      <View style={styles.switchText}>
        <Text style={styles.label}>{label}</Text>
        {hint && <Text style={styles.optional}>{hint}</Text>}
      </View>
      <Switch
        value={value}
        onValueChange={onChange}
        trackColor={{ true: "#6366f1" }}
        accessibilityLabel={label}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  field: { gap: 6 },
  label: { fontSize: 14, fontWeight: "600", color: "#374151" },
  required: { color: "#dc2626" },
  optional: { fontSize: 13, fontWeight: "400", color: "#6b7280" },
  input: {
    borderWidth: 1,
    borderColor: "#d1d5db",
    borderRadius: 8,
    paddingHorizontal: 14,
    paddingVertical: 11,
    fontSize: 15,
    color: "#111827",
    backgroundColor: "#ffffff",
  },
  inputError: { borderColor: "#dc2626" },
  error: { fontSize: 13, color: "#dc2626", lineHeight: 18 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#d1d5db",
    backgroundColor: "#ffffff",
  },
  chipOn: { borderColor: "#6366f1", backgroundColor: "#eef2ff" },
  chipText: { fontSize: 14, color: "#374151" },
  chipTextOn: { color: "#4338ca", fontWeight: "600" },
  switchRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  switchText: { flex: 1, gap: 2 },
});
