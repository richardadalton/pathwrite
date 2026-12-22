import type { RestoreKeyValue } from "@daltonr/pathwrite-core";
import type { EmployeeDetails } from "./employee-details.types";

export interface OnboardingData {
  employeeName: string;
  details?: RestoreKeyValue<EmployeeDetails>;
  [key: string]: unknown;
}

export const ONBOARDING_INITIAL: OnboardingData = {
  employeeName: "",
};
