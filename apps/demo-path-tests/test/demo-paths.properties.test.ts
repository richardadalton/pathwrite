import { describe, it, expect } from "vitest";
import fc from "fast-check";
import { checkPath, PathEngine } from "@daltonr/pathwrite-core";

// Demo path definitions live in apps/. All adapter imports there are type-only
// (import type ...) so they are stripped at runtime and cause no resolution issue.
import {
  subscriptionPath,
  INITIAL_DATA as SUBSCRIPTION_INITIAL,
  type SubscriptionData,
} from "../../react-demos/demo-react-skip/src/subscription";
import { onboardingPath, type OnboardingData } from "../../react-demos/demo-react-wizard/src/onboarding";
import {
  addressPath,
  INITIAL_DATA as ADDRESS_INITIAL,
  type AddressData,
} from "../../react-demos/demo-react-stepchoice/src/address-path";
import {
  mainPath as skipPath,
  INITIAL_DATA as SKIP_INITIAL,
  type DemoData,
} from "../../react-native-demos/demo-rn-showcase/src/features/demo-path";
import {
  coursePath,
  getQuizScore,
  INITIAL_DATA as COURSE_INITIAL,
} from "../../vue-demos/demo-vue-course/src/course";
import { TOPIC_IDS, TOPICS } from "../../vue-demos/demo-vue-course/src/topics";
import { contactFormPath, type ContactData } from "../../react-demos/demo-react-form/src/path";
import { approvalWorkflowPath } from "../../react-demos/demo-react-subwizard/src/approval";
import type { DocumentData } from "../../react-demos/demo-react-subwizard/src/types";

describe("workflow demo — definitions", () => {
  it("none has a mistake in how it is put together", () => {
    const problems = [
      ...checkPath(subscriptionPath),
      ...checkPath(onboardingPath),
      ...checkPath(addressPath),
      ...checkPath(skipPath),
      ...checkPath(coursePath),
      ...checkPath(contactFormPath),
      ...checkPath(approvalWorkflowPath),
    ];
    expect(problems).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// subscriptionPath — skip conditions
// ---------------------------------------------------------------------------

describe("workflow demo — subscriptionPath skip conditions", () => {
  // Complete data, so that only the skip conditions decide where Next goes.
  const complete = {
    ...SUBSCRIPTION_INITIAL,
    shippingName: "x",
    shippingAddress: "x",
    shippingCity: "x",
    shippingPostcode: "x",
    cardNumber: "x",
    cardExpiry: "x",
    cardCvc: "x",
  };
  // Any string at all reaches the skip conditions, not only the two real plans.
  const arbPlan = fc.oneof(fc.constant("free"), fc.constant("paid"), fc.string()) as fc.Arbitrary<
    SubscriptionData["plan"]
  >;

  it("payment is skipped ↔ plan === 'free', for any plan value", async () => {
    await fc.assert(
      fc.asyncProperty(arbPlan, async (plan) => {
        const engine = new PathEngine<SubscriptionData>();
        await engine.start(subscriptionPath, { ...complete, plan });
        await engine.goToStep("shipping-address");
        await engine.next();
        expect(engine.snapshot()!.stepId).toBe(plan === "free" ? "review" : "payment");
      })
    );
  });

  it("billing-address is skipped ↔ plan === 'free' || billingSameAsShipping, for any inputs", async () => {
    await fc.assert(
      fc.asyncProperty(arbPlan, fc.boolean(), async (plan, billingSameAsShipping) => {
        const engine = new PathEngine<SubscriptionData>();
        await engine.start(subscriptionPath, { ...complete, plan, billingSameAsShipping });
        await engine.goToStep("payment");
        await engine.next();
        const skipped = plan === "free" || billingSameAsShipping;
        expect(engine.snapshot()!.stepId).toBe(skipped ? "review" : "billing-address");
      })
    );
  });

  // Strings with at least one non-whitespace character — passes the .trim() checks
  // used in fieldErrors. fc.string({ minLength: 1 }) can generate " " (single space)
  // which trim()s to "", failing the "required" guards and blocking navigation before
  // the steps under test. This is valid validation behaviour, not a bug, but it means
  // end-to-end traversal tests need non-blank field values.
  const nonBlankString = fc.string({ minLength: 1 }).filter((s) => s.trim().length > 0);

  it("free plan: payment and billing-address are never visited regardless of other field values", async () => {
    const arbFreeData = fc
      .record({
        shippingName: nonBlankString,
        shippingAddress: nonBlankString,
        shippingCity: nonBlankString,
        shippingPostcode: nonBlankString,
        billingSameAsShipping: fc.boolean(),
      })
      .map((fields) => ({
        ...fields,
        plan: "free" as const,
        cardNumber: "4111111111111111",
        cardExpiry: "12/26",
        cardCvc: "123",
        billingName: "x",
        billingAddress: "x",
        billingCity: "x",
        billingPostcode: "x",
      }));

    await fc.assert(
      fc.asyncProperty(arbFreeData, async (data) => {
        const engine = new PathEngine<SubscriptionData>();
        await engine.start(subscriptionPath, data);
        await engine.next();
        await engine.next();
        expect(engine.snapshot()!.stepId).toBe("review");
        // On the last step, `steps` is the route taken: skipped steps are not in it.
        expect(engine.snapshot()!.steps.map((s) => s.id)).toEqual([
          "select-plan",
          "shipping-address",
          "review",
        ]);
      })
    );
  });

  it("paid plan + billingSameAsShipping=false: both payment and billing-address are always visited", async () => {
    const arbPaidNonSameData = fc
      .record({
        shippingName: nonBlankString,
        shippingAddress: nonBlankString,
        shippingCity: nonBlankString,
        shippingPostcode: nonBlankString,
        cardNumber: nonBlankString,
        cardExpiry: nonBlankString,
        cardCvc: nonBlankString,
        billingName: nonBlankString,
        billingAddress: nonBlankString,
        billingCity: nonBlankString,
        billingPostcode: nonBlankString,
      })
      .map((fields) => ({ ...fields, plan: "paid" as const, billingSameAsShipping: false }));

    await fc.assert(
      fc.asyncProperty(arbPaidNonSameData, async (data) => {
        const engine = new PathEngine<SubscriptionData>();
        await engine.start(subscriptionPath, data);
        await engine.next();
        await engine.next();
        expect(engine.snapshot()!.stepId).toBe("payment");
        await engine.next();
        expect(engine.snapshot()!.stepId).toBe("billing-address");
        await engine.next();
        expect(engine.snapshot()!.stepId).toBe("review");
      })
    );
  });
});

// ---------------------------------------------------------------------------
// onboardingPath — guard consistency
// ---------------------------------------------------------------------------

describe("workflow demo — onboardingPath guard consistency", () => {
  it("about-you: Next and fieldErrors never disagree (no silent block, no unguarded proceed)", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.record({
          jobTitle: fc.string({ maxLength: 50 }),
          experience: fc.oneof(fc.constant(""), fc.string({ minLength: 1, maxLength: 20 })),
        }),
        async (answers) => {
          const engine = new PathEngine<OnboardingData>();
          await engine.start(onboardingPath, answers);
          await engine.goToStep("about-you");
          const hasError = Object.keys(engine.snapshot()!.fieldErrors).length > 0;

          // If they disagree, the wizard either shows no error message when
          // blocked, or allows proceeding despite errors.
          await engine.next();
          expect(engine.snapshot()!.stepId).toBe(hasError ? "about-you" : "preferences");
        }
      )
    );
  });
});

// ---------------------------------------------------------------------------
// addressPath — StepChoice routing
// ---------------------------------------------------------------------------

describe("workflow demo — addressPath StepChoice routing", () => {
  it("chooses 'address-us' only for country === 'US'; every other string gets 'address-ie'", async () => {
    await fc.assert(
      fc.asyncProperty(fc.oneof(fc.constant("US"), fc.string()), async (country) => {
        const engine = new PathEngine<AddressData>();
        await engine.start(addressPath, { ...ADDRESS_INITIAL, country });
        await engine.goToStep("address");
        expect(engine.snapshot()!.formId).toBe(country === "US" ? "address-us" : "address-ie");
      })
    );
  });
});

// ---------------------------------------------------------------------------
// skipPath (RN demo) — shouldSkip invariant
// ---------------------------------------------------------------------------

describe("workflow demo — skipPath shouldSkip", () => {
  it.each([true, false])("optional is skipped ↔ skipNext (%s)", async (skipNext) => {
    const engine = new PathEngine<DemoData>();
    await engine.start(skipPath, { ...SKIP_INITIAL, skipNext });
    await engine.goToStep("skip-toggle");
    await engine.next();
    expect(engine.snapshot()!.stepId).toBe(skipNext ? "subwizard-intro" : "optional");
  });
});

// ---------------------------------------------------------------------------
// coursePath — quiz scoring
// ---------------------------------------------------------------------------

describe("workflow demo — coursePath quiz scoring", () => {
  it("getQuizScore returns a value in [0, 100] for any answer dictionary", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(...TOPIC_IDS),
        fc.dictionary(fc.string({ minLength: 1, maxLength: 10 }), fc.string({ minLength: 1, maxLength: 10 })),
        async (topicId, answers) => {
          const data = {
            ...COURSE_INITIAL,
            quizAnswers: { ...COURSE_INITIAL.quizAnswers, [topicId]: answers },
          };
          const score = getQuizScore(topicId, data);
          expect(score).toBeGreaterThanOrEqual(0);
          expect(score).toBeLessThanOrEqual(100);
        }
      )
    );
  });

  // Stating the rule, not flagging it. Every topic has three questions and the
  // gate is `score > 70`, so two correct rounds to 67 and only a perfect score
  // advances. That is a property of the demo's content, and whether a demo
  // course should demand 100% is a design question for the demo, not the
  // engine. Pinned here so a change to either number is deliberate.
  it("a topic quiz advances only on a perfect score: three questions against a >70% gate", async () => {
    // Math.round((2/3) * 100) = 67, which is not > 70, so there is no
    // partial-credit route through any topic.
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(...TOPIC_IDS),
        fc.integer({ min: 0, max: 2 }), // 0, 1, or 2 correct answers — never all 3
        async (topicId, numCorrect) => {
          const topic = TOPICS[topicId];
          const answers = Object.fromEntries(
            topic.quizQuestions.map((q, i) => [q.id, i < numCorrect ? q.correctOptionId : "wrong"])
          );
          const data = {
            ...COURSE_INITIAL,
            quizAnswers: { ...COURSE_INITIAL.quizAnswers, [topicId]: answers },
          };
          const score = getQuizScore(topicId, data);

          // At most 67 (2/3 = 66.67 → 67), never 100
          expect(score).toBeLessThanOrEqual(67);
          // And it always fails the >70 threshold
          expect(score > 70).toBe(false);
        }
      )
    );
  });

  it("getQuizScore === 100 iff every question is answered correctly", async () => {
    await fc.assert(
      fc.asyncProperty(fc.constantFrom(...TOPIC_IDS), async (topicId) => {
        const topic = TOPICS[topicId];
        const allCorrect = Object.fromEntries(topic.quizQuestions.map((q) => [q.id, q.correctOptionId]));
        const data = {
          ...COURSE_INITIAL,
          quizAnswers: { ...COURSE_INITIAL.quizAnswers, [topicId]: allCorrect },
        };
        expect(getQuizScore(topicId, data)).toBe(100);
      })
    );
  });
});

// ---------------------------------------------------------------------------
// contactFormPath — field warnings
// ---------------------------------------------------------------------------

describe("workflow demo — contactFormPath field warnings", () => {
  const validBase = { name: "Test", subject: "support", message: "x".repeat(10) };

  it("gmail typo detector fires for all four known misspellings", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom("gmial", "gmali", "gmal", "gamil"),
        fc.string({ minLength: 1, maxLength: 20 }).filter((s) => /^[a-z0-9]+$/i.test(s)),
        fc.string({ minLength: 2, maxLength: 10 }).filter((s) => /^[a-z0-9]+$/i.test(s)),
        async (misspelling, localPart, tld) => {
          const email = `${localPart}@${misspelling}.${tld}`;
          const engine = new PathEngine<ContactData>();
          await engine.start(contactFormPath, { ...validBase, email });
          expect(engine.snapshot()!.fieldWarnings.email).toBeTruthy();
        }
      )
    );
  });

  it("gmail typo detector never fires for @gmail.com addresses", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.string({ minLength: 1, maxLength: 30 }).filter((s) => /^[a-z0-9.+_-]+$/i.test(s)),
        async (localPart) => {
          const email = `${localPart}@gmail.com`;
          const engine = new PathEngine<ContactData>();
          await engine.start(contactFormPath, { ...validBase, email });
          expect(engine.snapshot()!.fieldWarnings.email).toBeUndefined();
        }
      )
    );
  });
});

// ---------------------------------------------------------------------------
// approvalWorkflowPath — approval gate
// ---------------------------------------------------------------------------

describe("workflow demo — approvalWorkflowPath approval gate", () => {
  it("approval-review is blocked while any selected approver has no decision", async () => {
    const arbApprovers = fc.uniqueArray(fc.constantFrom("alice", "bob", "carol", "dave", "eve"), {
      minLength: 1,
      maxLength: 5,
    });

    await fc.assert(
      fc.asyncProperty(arbApprovers, arbApprovers, async (selectedApprovers, decidedSubset) => {
        // Build a results map from the intersection of decided ∩ selected
        const decided = decidedSubset.filter((id) => selectedApprovers.includes(id));
        const results = Object.fromEntries(
          decided.map((id) => [id, { decision: "approved" as const, comment: "" }])
        );
        const data = {
          title: "Doc",
          description: "Desc",
          approvers: selectedApprovers,
          approvalResults: results,
        };
        const engine = new PathEngine<DocumentData>();
        await engine.start(approvalWorkflowPath, data);
        await engine.goToStep("approval-review");
        const errors = engine.snapshot()!.fieldErrors;
        const pending = selectedApprovers.filter((id) => !results[id]);

        if (pending.length > 0) {
          expect(errors._).toBeTruthy();
          expect(errors._).toContain(`${pending.length}`);
        } else {
          expect(errors._).toBeUndefined();
        }
      })
    );
  });
});
