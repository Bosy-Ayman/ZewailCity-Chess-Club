import { podiumFromTournament } from "./tournamentPodium";
import { isKnockoutTournament } from "./tournamentRegistration";

// The shape of the club's Crown Elimination II record: a single-elimination bracket with no points
// column, no saved podium, and a third-place match recorded on the tournament.
const KNOCKOUT = {
  type: "Single Elimination",
  title: "Crown Elimination II",
  winner: "Farah Ahmed",
  thirdPlaceResult: "0-2",
  podium: [],
  playersList: [
    { name: "Nour-Eldin Mohamed Abdelrazek" },
    { name: "Mohamed Sherkawy" },
    // Registration order puts a semi-final loser third; a points sort used to name him.
    { name: "Mohamed Emam" },
    { name: "Abdelrahman Mohamed" },
    { name: "Ahmed Gamal" },
    { name: "Farah Ahmed" },
    { name: "Youssef Mohamed" },
    { name: "Amr Mohamed Elhamsa" }
  ],
  matches: [
    { round: 1, white: "Ahmed Gamal", black: "Youssef Mohamed", result: "2-0" },
    { round: 1, white: "Amr Mohamed Elhamsa", black: "Mohamed Emam", result: "0-2" },
    { round: 1, white: "Abdelrahman Mohamed", black: "Nour-Eldin Mohamed Abdelrazek", result: "1-1 (Armageddon: White Wins)" },
    { round: 1, white: "Farah Ahmed", black: "Mohamed Sherkawy", result: "1-1 (Armageddon: White Wins)" },
    { round: 2, white: "Ahmed Gamal", black: "Mohamed Emam", result: "2-0" },
    { round: 2, white: "Abdelrahman Mohamed", black: "Farah Ahmed", result: "1-1 (Armageddon: Black Wins)" },
    { round: 3, white: "Ahmed Gamal", black: "Farah Ahmed", result: "1-3" }
  ]
};

describe("podiumFromTournament", () => {
  test("a knockout takes its places from the bracket, not from registration order", () => {
    const podium = podiumFromTournament(KNOCKOUT);
    expect(podium.winner.name).toBe("Farah Ahmed");
    expect(podium.runnerUp.name).toBe("Ahmed Gamal");
    // The third-place match was 0-2: white is the first semi-final's loser, so black (Abdelrahman)
    // took third. Mohamed Emam is third in registration order and is not third.
    expect(podium.thirdPlace.name).toBe("Abdelrahman Mohamed");
  });

  test("a knockout with no third-place match names nobody third", () => {
    const podium = podiumFromTournament({ ...KNOCKOUT, thirdPlaceResult: "" });
    expect(podium.thirdPlace).toBeNull();
    expect(podium.winner.name).toBe("Farah Ahmed");
    expect(podium.runnerUp.name).toBe("Ahmed Gamal");
  });

  test("a saved podium wins over the bracket", () => {
    const podium = podiumFromTournament({
      ...KNOCKOUT,
      podium: [
        { name: "Farah Ahmed", place: 1 },
        { name: "Ahmed Gamal", place: 2 },
        { name: "Mohamed Emam", place: 3 }
      ]
    });
    expect(podium.thirdPlace.name).toBe("Mohamed Emam");
  });

  test("a Swiss keeps the top of its points table", () => {
    const podium = podiumFromTournament({
      type: "Swiss",
      winner: "Farah Ahmed",
      podium: [],
      playersList: [
        { name: "Ahmed Gamal", points: 4 },
        { name: "Farah Ahmed", points: 4.5 },
        { name: "Abdelrahman Mohamed", points: 3 },
        { name: "Mohamed Emam", points: 3.5 }
      ],
      matches: []
    });
    expect(podium.winner.name).toBe("Farah Ahmed");
    expect(podium.runnerUp.name).toBe("Ahmed Gamal");
    expect(podium.thirdPlace.name).toBe("Mohamed Emam");
  });

  test("a Swiss with no points recorded still names the stored winner", () => {
    const podium = podiumFromTournament({ type: "Swiss", winner: "Farah Ahmed", playersList: [], matches: [] });
    expect(podium.winner.name).toBe("Farah Ahmed");
    expect(podium.thirdPlace).toBeNull();
  });

  test("recognises both knockout wordings the club uses", () => {
    expect(isKnockoutTournament("Single Elimination")).toBe(true);
    expect(isKnockoutTournament("Knockout Championship")).toBe(true);
    expect(isKnockoutTournament("Swiss")).toBe(false);
  });
});
