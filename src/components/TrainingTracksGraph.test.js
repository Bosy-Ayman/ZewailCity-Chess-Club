import {
  calculateApplicationAnalytics,
  deduplicateApplicationsByEmail,
  inferTraineeSkillAssessment
} from "./TrainingTracksGraph";

const makeApplication = (overrides = {}) => ({
  roleTitle: "Trainee Member",
  department: "Trainee Development",
  roleSpecificData: { roleSpecificData: {} },
  ...overrides
});

describe("training track analytics", () => {
  test("counts accepted and rejected statuses instead of treating them as pending", () => {
    const analytics = calculateApplicationAnalytics([
      makeApplication({ status: "Accepted" }),
      makeApplication({ status: "Pending" }),
      makeApplication({ status: "Rejected" })
    ]);

    expect(analytics.statusCounts).toEqual({
      Pending: 1,
      Accepted: 1,
      Rejected: 1
    });
  });

  test("does not turn uncollected trainee answers into zero-valued results", () => {
    const analytics = calculateApplicationAnalytics([
      makeApplication({
        roleSpecificData: {
          roleSpecificData: {
            "trainee-skill-level": "beginner",
            "trainee-goals": "Improve my chess"
          }
        }
      })
    ]);

    expect(analytics.sessionDemand).toBeNull();
    expect(analytics.sessionResponseCount).toBe(0);
    expect(analytics.tournamentInterested).toBeNull();
    expect(analytics.universityInterest).toBeNull();
    expect(analytics.topGoals).toEqual([["Improve my chess", 1]]);
  });

  test("aggregates submitted session, tournament, representation, and trainer rating responses", () => {
    const analytics = calculateApplicationAnalytics([
      makeApplication({
        roleSpecificData: {
          roleSpecificData: {
            "trainee-sessions": "2",
            "trainee-tournament-experience": "rated",
            "trainee-university-representation": "after-training"
          }
        }
      }),
      makeApplication({
        roleSpecificData: {
          roleSpecificData: {
            "trainee-sessions": "3-plus",
            "trainee-tournament-experience": "never",
            "trainee-university-representation": "no-social-play"
          }
        }
      }),
      {
        roleTitle: "Trainer Member",
        department: "Training & Masterclasses",
        roleSpecificData: { roleSpecificData: { "chess-score": "1650" } }
      }
    ]);

    expect(analytics.sessionDemand).toBe(5);
    expect(analytics.sessionResponseCount).toBe(2);
    expect(analytics.tournamentInterested).toBe(1);
    expect(analytics.universityInterest).toBe(1);
    expect(analytics.averageTrainerRating).toBe(1650);
    expect(analytics.maxTrainerRating).toBe(1650);
  });

  test("does not assign a skill tier when an application has no assessment data", () => {
    expect(inferTraineeSkillAssessment({ roleSpecificData: { roleSpecificData: {} } })).toBeNull();
    expect(inferTraineeSkillAssessment({ roleSpecificData: { "trainee-skill-level": "beginner" } })).toBe("beginner");
  });

  test("counts an applicant once and prefers their accepted application", () => {
    const uniqueApplications = deduplicateApplicationsByEmail([
      { email: "player@example.com", status: "Pending" },
      { email: " PLAYER@example.com ", status: "Accepted" },
      { status: "Pending" },
      { status: "Pending" }
    ]);

    expect(uniqueApplications).toHaveLength(3);
    expect(uniqueApplications.find(application => application.email)?.status).toBe("Accepted");
  });
});
