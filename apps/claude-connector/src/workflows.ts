import type { PathData, PathDefinition } from "@daltonr/pathwrite-core";
import type { ConversationOptions } from "@daltonr/pathwrite-conversation";
import { createClaimPath, demoPolicies } from "@daltonr/pathwrite-demo-workflow-insurance-claim";
import {
  createApplicationPath,
  INITIAL_DATA,
  MockApplicationServices,
} from "@daltonr/pathwrite-demo-workflow-job-application";

// What this server offers: each workflow package, and how to talk about it.

export interface Workflow {
  /** The tool's name. */
  name: string;
  title: string;
  about: string;
  path(): PathDefinition;
  initialData?: PathData;
  conversation: ConversationOptions;
}

const services = new MockApplicationServices();
const roles = await services.getRoles();

export const workflows: Workflow[] = [
  {
    name: "insurance_claim",
    title: "Car insurance claim",
    about:
      "Takes a person through a car insurance claim. A demo: tell them to use made-up details, and that nothing goes to an insurer. If someone may be in danger, deal with that first.",
    path: () => createClaimPath(demoPolicies()),
    conversation: {
      jumps: true,
      steps: {
        "insurance-claim:safety": {
          purpose: "Before anything else, find out whether everyone is all right.",
        },
        "insurance-claim:emergency": {
          purpose: "Somebody is not safe. Tell them to call the emergency services now; the claim can wait.",
        },
        "insurance-claim:policy": { purpose: "Find their policy." },
        "insurance-claim:incident": { purpose: "Learn what kind of incident it was, when and where." },
        "insurance-claim:collision": {
          purpose: "Hear what happened in their own words, and how many other vehicles were involved.",
        },
        "insurance-claim:theft": { purpose: "Learn what was stolen, and where the keys were." },
        "insurance-claim:weather": { purpose: "Learn what the weather did to the car." },
        "insurance-claim:glass": { purpose: "Learn which glass is damaged." },
        "insurance-claim:vehicles": {
          purpose:
            "Add each of the other vehicles, one at a time. If they remember another, raise the number and add it.",
        },
        "insurance-claim:injuries": { purpose: "Add each person who was hurt, one at a time." },
        "insurance-claim:police": {
          purpose:
            "A police report is needed for a theft, an injury, or a driver who did not stop. If they have not reported it, they must before the claim can go in.",
        },
        "insurance-claim:drivable": {
          purpose: "Find out whether the car can be driven. If it cannot, arrange recovery.",
        },
        "insurance-claim:review": { purpose: "Read the claim back briefly and correct anything wrong." },
        "vehicle:which-vehicle": {
          purpose: "Identify the other vehicle, and learn whether its driver stopped.",
        },
        "vehicle:driver": { purpose: "Get the driver's name, or the owner's if it was parked." },
        "vehicle:vehicle-damage": { purpose: "Learn what damage the other vehicle has." },
        "injured-person:injury": {
          purpose: "Learn who was hurt and how. Be kind: this may be the person you are talking to.",
        },
        "injured-person:hospital": { purpose: "Find out which hospital treated them." },
        "injured-person:consent": { purpose: "Ask whether an injury adviser may contact them." },
        "recovery:pick-up": { purpose: "Arrange for the car to be collected." },
        "recovery:phone": { purpose: "Get a number for the recovery driver to call." },
        "remove:which": { purpose: "Find out which one to remove from the list." },
      },
    },
  },
  {
    name: "job_application",
    title: "Job application",
    about:
      "Takes a person through a job application. A demo: tell them to use made-up details, and that nothing goes to an employer.",
    path: () => createApplicationPath(services) as PathDefinition,
    initialData: INITIAL_DATA,
    // This workflow was written for forms and describes nothing itself, so its fields are given here.
    conversation: {
      steps: {
        "job-application:role": {
          purpose: `Find out which open role they want: ${roles.map(({ id, label }) => `${label} (${id})`).join(", ")}.`,
          fields: { roleId: { label: "Role", options: roles.map(({ id }) => id) } },
        },
        "job-application:experience": {
          purpose: "Learn how long they have worked in this field and what they are good at.",
          fields: {
            yearsExperience: { label: "Years of relevant experience", hint: "A number, such as 6." },
            skills: { label: "Main skills" },
          },
        },
        "job-application:eligibility": { purpose: "An automatic check, with nothing to ask. Go on." },
        "job-application:cover-letter": {
          purpose: "Get a short cover letter. Offer to draft it with them from what they say.",
          fields: { coverLetter: { label: "Cover letter", hint: "At least 20 characters." } },
        },
        "job-application:review": { purpose: "Read the answers back and correct anything wrong." },
      },
    },
  },
];
