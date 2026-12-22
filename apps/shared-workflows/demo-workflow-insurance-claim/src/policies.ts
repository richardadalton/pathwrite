// Stands in for the insurer's policy service: slow, and it can fail.

export interface Policy {
  number: string;
  cover: "comprehensive" | "third party only";
  car: string;
}

export interface PolicyService {
  find(number: string): Promise<Policy | undefined>;
}

const POLICIES: Policy[] = [
  { number: "1001", cover: "comprehensive", car: "Volkswagen Polo" },
  { number: "1002", cover: "third party only", car: "Ford Fiesta" },
  { number: "1003", cover: "comprehensive", car: "Skoda Octavia" },
];

/** The first lookup of 1003 fails, to show an error and a retry. */
export function demoPolicies(delay = 400): PolicyService {
  let failed = false;
  return {
    async find(number) {
      await new Promise((resolve) => setTimeout(resolve, delay));
      if (number === "1003" && !failed) {
        failed = true;
        throw new Error("The policy service did not answer.");
      }
      return POLICIES.find((policy) => policy.number === number);
    },
  };
}
