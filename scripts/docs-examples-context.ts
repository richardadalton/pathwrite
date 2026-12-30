/**
 * What the documentation's examples take as given: the reader's own components,
 * services, paths and types, and Pathwrite values introduced in the text.
 * `check-docs.mjs` uses it for names an example does not declare.
 *
 * The reader's own are `any`. Anything that comes from Pathwrite must have its
 * real type here, or mistakes in how the examples use it would be missed.
 */
import type {
  PathData,
  PathDefinition,
  PathEngine,
  PathObserver,
  PathSnapshot,
  PathStore,
} from "@daltonr/pathwrite-core";
import type { UsePathReturn } from "@daltonr/pathwrite-react";

// Pathwrite's own, as an app holds them.
export declare const engine: PathEngine<any>;
export declare const snapshot: PathSnapshot<any>;
export declare const store: PathStore;
export declare const analyticsObserver: PathObserver;
export declare const auditLogObserver: PathObserver;
export declare const next: UsePathReturn["next"];
export declare const previous: UsePathReturn["previous"];
export declare const cancel: UsePathReturn["cancel"];
export declare const goToStepChecked: UsePathReturn["goToStepChecked"];
export declare const resetStep: UsePathReturn["resetStep"];
export declare const restart: UsePathReturn["restart"];
export declare const retry: UsePathReturn["retry"];
export declare const suspend: UsePathReturn["suspend"];
export declare const validate: UsePathReturn["validate"];
export declare const observers: PathObserver[];
export declare const goToStep: UsePathReturn["goToStep"];
export declare const startSubPath: UsePathReturn["startSubPath"];

// The reader's paths and the values that go with them.
export declare const applicationPath: PathDefinition<any>;
export declare const onboardingPathV2: PathDefinition<any>;
export declare const approvalSubPath: PathDefinition<any>;
export declare const claimPath: PathDefinition<any>;
export declare const savedClaim: any;
export declare const checkoutPath: PathDefinition<any>;
export declare const contactTabsPath: PathDefinition<any>;
export declare const employeeDetailsPath: PathDefinition<any>;
export declare const hiringPath: PathDefinition<any>;
export declare const myPath: PathDefinition<any>;
export declare const onboardingWizard: PathDefinition<any>;
export declare const registrationPath: PathDefinition<any>;
export declare const signup: PathDefinition<any>;
export declare const myObserver: PathObserver<any>;
export declare const pathDefinitions: Record<string, PathDefinition>;
export declare const mySteps: Record<string, any>;
export declare const createOnboardingPath: (services: any) => PathDefinition<any>;
export declare const path: PathDefinition<any>;
export declare const initialData: PathData;
export declare const INITIAL_DATA: any;
export declare const DETAILS_INITIAL: PathData;
export declare const key: string;
export declare const stepId: string;
export declare const value: any;
export declare const options: any;
export declare const meta: Record<string, unknown>;
export declare const reviewers: { name: string }[];
export declare const userId: string;
export declare const token: string;

// The reader's components.
export declare const AddressForm: any;
export declare const ApplicantStep: any;
export declare const ConfirmStep: any;
export declare const ConfirmationStep: any;
export declare const ContactTab: any;
export declare const CoverNoteStep: any;
export declare const CourseNameStep: any;
export declare const CourseReviewStep: any;
export declare const DepartmentTab: any;
export declare const DetailsForm: any;
export declare const DetailsStep: any;
export declare const EUAddressForm: any;
export declare const EligibilityStep: any;
export declare const EquipmentTab: any;
export declare const GlobalNav: any;
export declare const MyProgressBar: any;
export declare const NameStep: any;
export declare const OfferStep: any;
export declare const PaymentForm: any;
export declare const PersonalDetailsStep: any;
export declare const PersonalTab: any;
export declare const PlanStep: any;
export declare const ReviewPanel: any;
export declare const ReviewStep: any;
export declare const RolesTab: any;
export declare const SearchResultsStep: any;
export declare const Spinner: any;
export declare const SubjectNameStep: any;
export declare const SubjectReviewStep: any;
export declare const SubjectTeacherStep: any;
export declare const USAddressForm: any;
export declare const UsernameStep: any;
export declare const WorkTab: any;

// The reader's functions and services.
export declare const askWhetherToContinue: (...args: any[]) => any;
export declare const buildList: (...args: any[]) => any;
export declare const enrichRecord: (...args: any[]) => any;
export declare const fetchFromSource: (...args: any[]) => any;
export declare const getAccessToken: (...args: any[]) => any;
export declare const handleComplete: (...args: any[]) => any;
export declare const incompleteSections: (data: any) => string[];
export declare const isValidDate: (...args: any[]) => any;
export declare const loadSavedAddresses: (...args: any[]) => any;
export declare const navigate: (...args: any[]) => any;
export declare const onLoadFailed: () => "retry" | "startFresh";
export declare const onRestoreError: (error: unknown) => void;
export declare const onDone: () => void;
export declare const publishDocument: (...args: any[]) => any;
export declare const queueForSync: (...args: any[]) => any;
export declare const saveCourse: (...args: any[]) => any;
export declare const saveProfile: (...args: any[]) => any;
export declare const sendCompletionNotification: (...args: any[]) => any;
export declare const setDraftSafe: (...args: any[]) => any;
export declare const submitContactRequest: (...args: any[]) => any;
export declare const submitOrder: (...args: any[]) => any;
export declare const submitSurveyResponse: (...args: any[]) => any;
export declare const submitToDownstream: (...args: any[]) => any;
export declare const validateExternally: (...args: any[]) => any;
export declare const Sentry: any;
export declare const accountApi: any;
export declare const analytics: any;
export declare const api: any;
export declare const app: any;
export declare const courseApi: any;
export declare const db: any;
export declare const eligibilityApi: any;
export declare const framework: any;
export declare const paymentsApi: any;
export declare const router: any;
export declare const syncQueue: any;
export declare const userApi: any;
export declare const MockApplicationServices: any;

// The reader's types. A class is also a value.
export declare class HiringApi {
  [method: string]: any;
}
export type Address = any;
export type AnalyticsService = any;
export type ApplicationData = any;
export type CartItem = any;
export type CheckoutData = any;
export type CourseApiClient = any;
export type EmployeeDetails = any;
export type AddressData = any;
export type Subject = any;
export type HiringData = any;
export type HiringServices = any;
export type MyData = any;
export type OnboardingData = any;
export type OnboardingServices = any;
export type SignupData = any;
export type SurveyData = any;
