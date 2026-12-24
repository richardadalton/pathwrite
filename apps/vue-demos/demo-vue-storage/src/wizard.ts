import type { PathData, PathDefinition } from "@daltonr/pathwrite-core";

// ---------------------------------------------------------------------------
// Data shapes
// ---------------------------------------------------------------------------

export interface Person {
  name: string;
  role: string;
}

export interface MemberProfile {
  department: string;
  startDate: string;
  bio: string;
  goals30: string;
  goals90: string;
}

/** Root wizard data */
export interface WizardData extends PathData {
  teamName: string;
  members: Person[];
  /** Keyed by member index (as string) so it survives JSON serialisation */
  profiles: Record<string, MemberProfile>;
}

/** Sub-wizard data — one instance per team member */
export interface ProfileSubData extends PathData {
  memberName: string;
  memberRole: string;
  memberIndex: number;
  department: string;
  startDate: string;
  bio: string;
  goals30: string;
  goals90: string;
}

// ---------------------------------------------------------------------------
// Initial data
// ---------------------------------------------------------------------------

export const INITIAL_DATA: WizardData = {
  teamName: "",
  members: [],
  profiles: {},
};

// ---------------------------------------------------------------------------
// Sub-wizard — per-member profile (background + goals)
// ---------------------------------------------------------------------------

export const memberProfileSubPath: PathDefinition<ProfileSubData> = {
  id: "member-profile",
  // Each path asks its own question before the Cancel button cancels it.
  confirmCancel: "Discard this profile?",
  steps: [
    {
      id: "background",
      title: "Background",
      fieldErrors: ({ data }) => ({
        department: !data.department?.toString().trim() ? "Department is required." : undefined,
        startDate: !data.startDate?.toString().trim() ? "Start date is required." : undefined,
        bio: !data.bio?.toString().trim() ? "A short bio is required." : undefined,
      }),
    },
    {
      id: "goals",
      title: "Goals",
      fieldErrors: ({ data }) => ({
        goals30: !data.goals30?.toString().trim() ? "30-day goals are required." : undefined,
        goals90: !data.goals90?.toString().trim() ? "90-day goals are required." : undefined,
      }),
    },
  ],
};

// ---------------------------------------------------------------------------
// Main wizard — team onboarding (3 steps)
// ---------------------------------------------------------------------------

export const teamOnboardingPath: PathDefinition<WizardData> = {
  id: "team-onboarding",
  // So that a session saved with a profile half-filled can be restored.
  subPaths: [memberProfileSubPath],
  // Cancelling deletes the saved session, so ask first.
  confirmCancel: "Discard this onboarding? Its saved progress will be deleted.",
  steps: [
    // ── Step 1: Build the list of people ──────────────────────────────────
    {
      id: "team-setup",
      title: "Team Setup",
      fieldErrors: ({ data }) => {
        const members = (data.members ?? []) as Person[];
        return {
          teamName: !data.teamName?.toString().trim() ? "Team name is required." : undefined,
          members:
            members.length === 0
              ? "Add at least one team member."
              : members.some((m) => !m.name?.toString().trim())
                ? "All members need a name."
                : undefined,
        };
      },
    },

    // ── Step 2: Launch a sub-wizard for each person ───────────────────────
    {
      id: "member-profiles",
      title: "Member Profiles",
      fieldErrors: ({ data }) => {
        const members = (data.members ?? []) as Person[];
        const profiles = (data.profiles ?? {}) as Record<string, MemberProfile>;
        const pending = members.filter((_, i) => !profiles[String(i)]?.department);
        return {
          _:
            pending.length > 0
              ? `${pending.length} profile${pending.length !== 1 ? "s" : ""} still need to be completed.`
              : undefined,
        };
      },
      // Merge the sub-wizard's collected data back into the parent's profiles map
      onSubPathComplete(_subPathId, subPathData, ctx, meta) {
        const idx = String(meta?.memberIndex as number);
        const existing = (ctx.data.profiles ?? {}) as Record<string, MemberProfile>;
        return {
          profiles: {
            ...existing,
            [idx]: {
              department: (subPathData.department as string) ?? "",
              startDate: (subPathData.startDate as string) ?? "",
              bio: (subPathData.bio as string) ?? "",
              goals30: (subPathData.goals30 as string) ?? "",
              goals90: (subPathData.goals90 as string) ?? "",
            },
          },
        };
      },
    },

    // ── Step 3: Read-only summary before final submit ─────────────────────
    {
      id: "summary",
      title: "Summary",
    },
  ],
};
