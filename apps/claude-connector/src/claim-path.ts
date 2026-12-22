import type {
  FieldErrors,
  PathData,
  PathDefinition,
  PathStep,
  PathStepContext,
  StepChoice,
} from "@daltonr/pathwrite-core";
import type { Policy, PolicyService } from "./policies.ts";

// A car insurance claim. Every rule is here, as ordinary Pathwrite guards,
// field errors, skips, choices and sub-paths. A front end only shows a step's
// `meta` and calls the engine.

/** What a front end needs to show a field: the markup does in a web form. */
export interface FieldInfo {
  label: string;
  hint?: string;
  options?: readonly string[];
}

/** A sub-path a front end can offer on a step, as a form would with a button. */
export interface SubPathInfo {
  label: string;
  path: PathDefinition;
  /** Set when it changes an existing item: what the sub-path starts with. */
  edit?: (data: PathData, item: number) => PathData | undefined;
}

export interface StepInfo {
  purpose: string;
  fields?: Record<string, FieldInfo>;
  subPaths?: Record<string, SubPathInfo>;
}

type Ctx = PathStepContext<PathData>;
type Step = PathStep | StepChoice;
const info = (meta: StepInfo) => meta as unknown as Record<string, unknown>;

// ---------------------------------------------------------------------------
// Rules used by several steps
// ---------------------------------------------------------------------------

const YES_NO = ["yes", "no"] as const;
const text = (value: unknown) => String(value ?? "").trim();
const required = (value: unknown, message = "Required.") => (text(value) ? undefined : message);
const oneOf = (options: readonly string[], value: unknown) =>
  options.includes(text(value)) ? undefined : `Must be one of: ${options.join(", ")}.`;
const count = (value: unknown, least: number) =>
  /^\d$/.test(text(value)) && Number(value) >= least ? undefined : `Must be a number from ${least} to 9.`;
const listOf = (value: unknown) => (Array.isArray(value) ? (value as PathData[]) : []);

const hasErrors = (errors: FieldErrors) => Object.values(errors).some(Boolean);

/** The step that applies: a choice stands for the inner step it selects. */
const effective = (step: Step, ctx: Ctx): PathStep =>
  "select" in step ? step.steps.find((inner) => inner.id === step.select(ctx))! : step;

/**
 * Pathwrite checks a step when it is left, so a jump, or a later change to an
 * earlier answer, can reach the end with a step unfinished. The last step
 * therefore asks every other step's own guard again.
 */
function checkedAtTheEnd(steps: Step[]): Step[] {
  const last = steps[steps.length - 1] as PathStep;
  return [
    ...steps.slice(0, -1),
    {
      ...last,
      canMoveNext: async (ctx) => {
        if (last.fieldErrors && hasErrors(last.fieldErrors(ctx))) return false;
        for (const item of steps.slice(0, -1)) {
          if (await item.shouldSkip?.(ctx)) continue;
          const step = effective(item, ctx);
          const title = item.title ?? item.id;
          const result = (await step.canMoveNext?.(ctx)) ?? !hasErrors(step.fieldErrors?.(ctx) ?? {});
          if (result === true) continue;
          const reason = typeof result === "object" ? result.reason : undefined;
          return { allowed: false, reason: `"${title}" is not finished. ${reason ?? ""}`.trim() };
        }
        return true;
      },
    },
  ];
}

// ---------------------------------------------------------------------------
// Sub-paths
// ---------------------------------------------------------------------------

const vehiclePath: PathDefinition = {
  id: "vehicle",
  title: "Other vehicle",
  steps: checkedAtTheEnd([
    {
      id: "which-vehicle",
      title: "The vehicle",
      meta: info({
        purpose: "Identify the other vehicle, and learn whether its driver stopped.",
        fields: {
          description: { label: "Vehicle", hint: "Such as: red Golf" },
          stopped: { label: "Did the driver stop, or was it parked?", options: YES_NO },
          registration: { label: "Registration", hint: 'Or "unknown".' },
        },
      }),
      fieldErrors: ({ data }) => ({
        description: required(data.description),
        stopped: oneOf(YES_NO, data.stopped),
        registration: required(data.registration),
      }),
    },
    {
      id: "driver",
      title: "Its driver",
      shouldSkip: ({ data }) => data.stopped === "no",
      meta: info({
        purpose: "Get the driver's name, or the owner's if it was parked.",
        fields: { driverName: { label: "Driver or owner", hint: 'Or "unknown".' } },
      }),
      fieldErrors: ({ data }) => ({ driverName: required(data.driverName) }),
    },
    {
      id: "vehicle-damage",
      title: "Its damage",
      meta: info({
        purpose: "Learn what damage the other vehicle has.",
        fields: { damage: { label: "Damage" } },
      }),
      fieldErrors: ({ data }) => ({ damage: required(data.damage) }),
    },
  ]),
};

const TREATMENT = ["none", "doctor", "hospital"] as const;

const personPath: PathDefinition = {
  id: "injured-person",
  title: "Injured person",
  steps: checkedAtTheEnd([
    {
      id: "injury",
      title: "The injury",
      meta: info({
        purpose: "Learn who was hurt and how. Be kind: this may be the person you are talking to.",
        fields: {
          person: { label: "Who was hurt" },
          injury: { label: "Injury", hint: "In their own words." },
          treatment: { label: "Treatment so far", options: TREATMENT },
        },
      }),
      fieldErrors: ({ data }) => ({
        person: required(data.person),
        injury: required(data.injury),
        treatment: oneOf(TREATMENT, data.treatment),
      }),
    },
    {
      id: "hospital",
      title: "Hospital",
      shouldSkip: ({ data }) => data.treatment !== "hospital",
      meta: info({
        purpose: "Find out which hospital treated them.",
        fields: { hospitalName: { label: "Hospital" } },
      }),
      fieldErrors: ({ data }) => ({ hospitalName: required(data.hospitalName) }),
    },
    {
      id: "consent",
      title: "Contact",
      meta: info({
        purpose: "Ask whether an injury adviser may contact them.",
        fields: { mayContact: { label: "May we contact them?", options: YES_NO } },
      }),
      fieldErrors: ({ data }) => ({ mayContact: oneOf(YES_NO, data.mayContact) }),
    },
  ]),
};

const DESTINATION = ["home", "garage"] as const;

const recoveryPath: PathDefinition = {
  id: "recovery",
  title: "Recovery",
  steps: checkedAtTheEnd([
    {
      id: "pick-up",
      title: "Pick-up",
      meta: info({
        purpose: "Arrange for the car to be collected.",
        fields: {
          carLocation: { label: "Where the car is now" },
          takeTo: { label: "Where to take it", options: DESTINATION },
        },
      }),
      fieldErrors: ({ data }) => ({
        carLocation: required(data.carLocation),
        takeTo: oneOf(DESTINATION, data.takeTo),
      }),
    },
    {
      id: "phone",
      title: "Contact number",
      meta: info({
        purpose: "Get a number for the recovery driver to call.",
        fields: { phone: { label: "Phone number", hint: "Made up, for this demo." } },
      }),
      fieldErrors: ({ data }) => ({
        phone: text(data.phone).replace(/\D/g, "").length >= 7 ? undefined : "Enter at least 7 digits.",
      }),
    },
  ]),
};

const removePath: PathDefinition = {
  id: "remove",
  title: "Remove one",
  steps: [
    {
      id: "which",
      title: "Which one",
      meta: info({
        purpose: "Find out which one to remove from the list.",
        fields: { number: { label: "Its place in the list", hint: "1 for the first." } },
      }),
      fieldErrors: ({ data }) => ({ number: count(data.number, 1) }),
    },
  ],
};

/** The hook for a step whose sub-paths add to, change and remove from a list. */
const keepsList =
  (key: string): PathStep["onSubPathComplete"] =>
  (subPathId, subPathData, { data }, meta) => {
    const list = [...listOf(data[key])];
    if (subPathId === "remove") list.splice(Number(subPathData.number) - 1, 1);
    else if (typeof meta?.item === "number") list[meta.item - 1] = subPathData;
    else list.push(subPathData);
    return { [key]: list };
  };

const listSubPaths = (key: string, what: string, path: PathDefinition): Record<string, SubPathInfo> => ({
  add: { label: `Add ${what}`, path },
  change: { label: `Change ${what}`, path, edit: (data, item) => listOf(data[key])[item - 1] },
  remove: { label: `Remove ${what}`, path: removePath },
});

// ---------------------------------------------------------------------------
// The claim
// ---------------------------------------------------------------------------

const INCIDENTS = ["collision", "theft", "weather", "glass"] as const;
const GLASS = ["windscreen", "side window", "rear window"] as const;
const DAY = 24 * 60 * 60 * 1000;

const policyNumber = (data: PathData) => text(data.policyNumber).replace(/\D/g, "");
const isHurt = (data: PathData) => data.anyoneHurt === "yes";
const isCollision = (data: PathData) => data.incidentType === "collision";
const needsPolice = (data: PathData) =>
  data.incidentType === "theft" ||
  isHurt(data) ||
  (isCollision(data) && listOf(data.vehicles).some((vehicle) => vehicle.stopped === "no"));

export function createClaimPath(policies: PolicyService): PathDefinition {
  const found = new Map<string, Policy | undefined>();
  const find = async (number: string) => {
    if (!found.has(number)) found.set(number, await policies.find(number));
    return found.get(number);
  };
  const today = () => new Date().toISOString().slice(0, 10);

  const incidentErrors = ({ data }: Ctx): FieldErrors => {
    const time = Date.parse(`${text(data.incidentDate)}T00:00:00Z`);
    const isDate = /^\d{4}-\d{2}-\d{2}$/.test(text(data.incidentDate)) && !Number.isNaN(time);
    return {
      incidentType: oneOf(INCIDENTS, data.incidentType),
      incidentDate: !isDate
        ? "Enter a date as YYYY-MM-DD."
        : time > Date.now() + DAY
          ? "That date is in the future."
          : undefined,
      incidentPlace: required(data.incidentPlace),
    };
  };
  const isLate = (data: PathData) =>
    Date.now() - Date.parse(`${text(data.incidentDate)}T00:00:00Z`) > 31 * DAY
      ? "This was over 30 days ago. The claim can go ahead, but may take longer."
      : undefined;

  const steps: Step[] = [
    {
      id: "safety",
      title: "Safety",
      // Back on the first step would cancel the claim.
      canMovePrevious: () => ({ allowed: false, reason: "This is the first step." }),
      meta: info({
        purpose: "Before anything else, find out whether everyone is all right.",
        fields: {
          anyoneHurt: { label: "Was anyone hurt?", options: YES_NO },
          safeNow: { label: "Is everyone safe now?", options: YES_NO },
        },
      }),
      fieldErrors: ({ data }) => ({
        anyoneHurt: oneOf(YES_NO, data.anyoneHurt),
        safeNow: oneOf(YES_NO, data.safeNow),
      }),
    },
    {
      id: "emergency",
      title: "Emergency help",
      shouldSkip: ({ data }) => data.safeNow !== "no",
      meta: info({
        purpose: "Somebody is not safe. Tell them to call the emergency services now; the claim can wait.",
        fields: { helpCalled: { label: "Have the emergency services been called?", options: YES_NO } },
      }),
      fieldErrors: ({ data }) => ({
        helpCalled: data.helpCalled === "yes" ? undefined : "Call the emergency services before going on.",
      }),
    },
    {
      id: "policy",
      title: "Your policy",
      meta: info({
        purpose: "Find their policy.",
        fields: {
          policyNumber: {
            label: "Policy number",
            hint: "This demo knows 1001 (comprehensive), 1002 (third party only) and 1003 (slow to answer).",
          },
        },
      }),
      fieldErrors: ({ data }) => ({ policyNumber: policyNumber(data) ? undefined : "Required." }),
      canMoveNext: async ({ data }) => {
        const number = policyNumber(data);
        if (!number) return false;
        return (await find(number))
          ? true
          : { allowed: false, reason: `There is no policy with the number ${number}.` };
      },
      onLeave: ({ data }) => ({ policy: found.get(policyNumber(data)) }),
    },
    {
      id: "incident",
      title: "What happened",
      meta: info({
        purpose: "Learn what kind of incident it was, when and where.",
        fields: {
          incidentType: {
            label: "Kind of incident",
            hint: "Collision covers hitting, or being hit by, anything.",
            options: INCIDENTS,
          },
          incidentDate: { label: "Date", hint: `As YYYY-MM-DD. Today is ${today()}.` },
          incidentPlace: { label: "Place" },
        },
      }),
      fieldErrors: incidentErrors,
      fieldWarnings: ({ data }) => ({ incidentDate: isLate(data) }),
      canMoveNext: (ctx) => {
        if (hasErrors(incidentErrors(ctx))) return false;
        const cover = found.get(policyNumber(ctx.data))?.cover;
        return cover === "third party only" && !isCollision(ctx.data)
          ? {
              allowed: false,
              reason: `This policy is third party only, so it does not cover ${ctx.data.incidentType}.`,
            }
          : true;
      },
    },
    {
      id: "details",
      title: "The details",
      select: ({ data }) => (oneOf(INCIDENTS, data.incidentType) ? "collision" : text(data.incidentType)),
      steps: [
        {
          id: "collision",
          title: "The collision",
          meta: info({
            purpose: "Hear what happened, and how many other vehicles were involved.",
            fields: {
              account: { label: "What happened", hint: "In their own words." },
              otherVehicles: { label: "How many other vehicles", hint: "0 if none." },
            },
          }),
          fieldErrors: ({ data }) => ({
            account: required(data.account),
            otherVehicles: count(data.otherVehicles, 0),
          }),
        },
        {
          id: "theft",
          title: "The theft",
          meta: info({
            purpose: "Learn what was stolen, and where the keys were.",
            fields: {
              stolen: { label: "What was stolen", options: ["car", "contents"] },
              keysInCar: { label: "Were the keys left in the car?", options: YES_NO },
            },
          }),
          fieldErrors: ({ data }) => ({
            stolen: oneOf(["car", "contents"], data.stolen),
            keysInCar: oneOf(YES_NO, data.keysInCar),
          }),
          fieldWarnings: ({ data }) => ({
            keysInCar:
              data.keysInCar === "yes" ? "Leaving the keys in the car may reduce what is paid." : undefined,
          }),
        },
        {
          id: "weather",
          title: "The weather damage",
          meta: info({
            purpose: "Learn what the weather did to the car.",
            fields: { account: { label: "What happened", hint: "Such as: a tree fell on the roof." } },
          }),
          fieldErrors: ({ data }) => ({ account: required(data.account) }),
        },
        {
          id: "glass",
          title: "The broken glass",
          meta: info({
            purpose: "Learn which glass is damaged.",
            fields: { pane: { label: "Which glass", options: GLASS } },
          }),
          fieldErrors: ({ data }) => ({ pane: oneOf(GLASS, data.pane) }),
        },
      ],
    },
    {
      id: "vehicles",
      title: "Other vehicles",
      shouldSkip: ({ data }) => !isCollision(data) || text(data.otherVehicles) === "0",
      meta: info({
        purpose: "Add each of the other vehicles, one at a time.",
        fields: {
          otherVehicles: { label: "How many other vehicles", hint: "Change it if they remember another." },
        },
        subPaths: listSubPaths("vehicles", "a vehicle", vehiclePath),
      }),
      fieldErrors: ({ data }) => {
        const added = listOf(data.vehicles).length;
        return {
          otherVehicles:
            count(data.otherVehicles, 1) ??
            (added === Number(data.otherVehicles)
              ? undefined
              : `${added} added, but there were ${text(data.otherVehicles)}.`),
        };
      },
      onSubPathComplete: keepsList("vehicles"),
    },
    {
      id: "injuries",
      title: "Injuries",
      shouldSkip: ({ data }) => !isHurt(data),
      meta: info({
        purpose: "Add each person who was hurt, one at a time.",
        fields: { peopleHurt: { label: "How many people were hurt" } },
        subPaths: listSubPaths("injured", "an injured person", personPath),
      }),
      fieldErrors: ({ data }) => {
        const added = listOf(data.injured).length;
        return {
          peopleHurt:
            count(data.peopleHurt, 1) ??
            (added === Number(data.peopleHurt)
              ? undefined
              : `${added} added, but there were ${text(data.peopleHurt)}.`),
        };
      },
      onSubPathComplete: keepsList("injured"),
    },
    {
      id: "police",
      title: "Police report",
      shouldSkip: ({ data }) => !needsPolice(data),
      meta: info({
        purpose:
          "A police report is needed for a theft, an injury, or a driver who did not stop. If they have not reported it, they must before the claim can go in.",
        fields: { policeReference: { label: "Police reference", hint: "Such as: PC-4471" } },
      }),
      fieldErrors: ({ data }) => ({
        policeReference: /\d/.test(text(data.policeReference))
          ? undefined
          : "Enter the reference the police gave. It contains a number.",
      }),
    },
    {
      id: "drivable",
      title: "Getting you moving",
      shouldSkip: ({ data }) => data.incidentType === "theft",
      meta: info({
        purpose: "Find out whether the car can be driven. If it cannot, arrange recovery.",
        fields: { canDrive: { label: "Can the car be driven?", options: YES_NO } },
        subPaths: {
          arrange: {
            label: "Arrange recovery, or change it",
            path: recoveryPath,
            edit: (data) => data.recovery as PathData | undefined,
          },
        },
      }),
      fieldErrors: ({ data }) => ({
        canDrive:
          oneOf(YES_NO, data.canDrive) ??
          (data.canDrive === "no" && !data.recovery ? "Recovery has not been arranged yet." : undefined),
      }),
      onSubPathComplete: (_id, recovery) => ({ recovery }),
    },
    {
      id: "review",
      title: "Review and submit",
      meta: info({
        purpose: "Read the claim back briefly and correct anything wrong. They submit it themselves.",
      }),
      fieldWarnings: ({ data }) => ({ incidentDate: isLate(data) }),
    },
  ];

  return { id: "insurance-claim", title: "Car insurance claim", steps: checkedAtTheEnd(steps) };
}
