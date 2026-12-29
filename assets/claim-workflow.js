// The motor claim, as a workflow. No screens and no framework:
// just the steps, their rules, and what counts as an answer.

const needs =
  (field, message) =>
  ({ data }) => ({
    [field]: data[field] ? undefined : message,
  });

export const vehicle = {
  id: "vehicle",
  steps: [
    {
      id: "owner",
      title: "Whose car",
      fieldErrors: needs("owner", "Choose whose car it is."),
    },
    {
      id: "insurer",
      title: "Their insurer",
      meta: { when: "Only for the other driver" },
      shouldSkip: ({ data }) => data.owner !== "theirs",
      fieldErrors: needs(
        "insurer",
        "Choose one. It's fine not to know.",
      ),
    },
    {
      id: "damage",
      title: "Damage",
      fieldErrors: needs("damage", "Choose where it was hit."),
    },
  ],
};

export const createClaimWorkflow = (policies) => ({
  id: "claim",
  subPaths: [vehicle],
  steps: [
    {
      id: "kind",
      title: "What happened",
      fieldErrors: needs("kind", "Choose what happened."),
    },
    {
      id: "police",
      title: "Crime report",
      meta: { when: "Only for theft" },
      shouldSkip: ({ data }) => data.kind !== "theft",
      fieldErrors: needs(
        "police",
        "Enter the reference. Anything will do here.",
      ),
    },
    {
      id: "vehicles",
      title: "Vehicles",
      meta: { when: "Only for a crash" },
      shouldSkip: ({ data }) => data.kind !== "crash",
      fieldErrors: ({ data }) => ({
        vehicles: data.vehicles.length
          ? undefined
          : "Add at least one vehicle.",
      }),
      onSubPathComplete: (id, added, { data }) => ({
        vehicles: [...data.vehicles, added],
      }),
    },
    {
      id: "hurt",
      title: "Injuries",
      meta: { when: "Only for a crash" },
      shouldSkip: ({ data }) => data.kind !== "crash",
      fieldErrors: needs("hurt", "Tell us whether anyone was hurt."),
    },
    {
      id: "care",
      title: "Medical care",
      meta: { when: "Only if someone was hurt" },
      shouldSkip: ({ data }) =>
        data.kind !== "crash" || data.hurt !== "yes",
      fieldErrors: needs("care", "Choose the closest answer."),
    },
    {
      id: "amount",
      title: "Repair cost",
      canMoveNext: async ({ data }) => {
        const limit = await policies.coverLimit();
        if (Number(data.amount) <= limit) return true;
        return {
          allowed: false,
          reason: `Your policy covers up to €${limit.toLocaleString("en-IE")}.`,
        };
      },
    },
    {
      id: "visit",
      title: "Assessor visit",
      meta: { when: "Only over €10,000" },
      shouldSkip: ({ data }) => Number(data.amount) <= 10000,
      fieldErrors: needs("visit", "Choose a day."),
    },
    { id: "review", title: "Check and send" },
  ],
});

export const blankClaim = {
  kind: "",
  police: "",
  vehicles: [],
  hurt: "",
  care: "",
  amount: "1500",
  visit: "",
};
export const blankVehicle = { owner: "", insurer: "", damage: "" };
