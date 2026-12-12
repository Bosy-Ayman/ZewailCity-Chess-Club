/**
 * Unified Tournament Winners, Historical Registry & User Account Linking
 *
 * Connects registered user accounts (by email, name, or explicit link)
 * with the historical tournament records from the Tournament Timeline and Hall of Fame.
 */

export const ALL_HISTORICAL_PLAYERS = [
  "Abdelrahman Mane3",
  "Abdelrahman Mohamed",
  "Abdelwahab Hamdi",
  "Ahmed Elkodariy",
  "Ahmed Emad",
  "Amr Khaled",
  "Arwa Ali Fathey",
  "Bosy Ayman",
  "Farah Ahmed",
  "Haneen Yasser",
  "Khaled Elsayed",
  "Makarios Mofid",
  "Mazen Allam",
  "Mazen Ayman",
  "Mohamed Eslam",
  "Mohamed Ezz",
  "NourEldin Newer",
  "Noureldin Mohamed",
  "Omar Ezz",
  "Omar Hafez",
  "Raphael Robier",
  "Salma Ashraf",
  "Youssef Yasser"
];

export const HISTORICAL_TOURNAMENTS = [
  {
    id: "hist-2026-spring",
    title: "King's Quest IIII Championship 2026",
    type: "Swiss System (5 Rounds)",
    category: "tournament",
    date: "2026-05-15",
    location: "Academic Building, Zewail City",
    image: "/Images/Tournaments/2025-2026/KingQuest4.jpg",
    description: "5-round Swiss championship featuring the top players of Zewail City competing for the 2026 season title.",
    winners: [
      { name: "Abdelrahman Mohamed", place: 1, title: "🥇 1st Place Champion" },
      { name: "Abdelwahab Hamdi", place: 2, title: "🥈 2nd Place" },
      { name: "Mohamed Eslam", place: 3, title: "🥉 3rd Place" }
    ]
  },
  {
    id: "hist-2026-aast",
    title: "AAST University Championship",
    type: "Swiss System (5 Rounds)",
    category: "tournament",
    date: "2026-05-14",
    location: "AAST University",
    image: "/Images/Tournaments/2025-2026/AASTUni.jpg",
    description: "Inter-university championship for October sector — 9 ZC members represented the university with stellar achievements.",
    winners: [
      { name: "Bosy Ayman", place: 1, title: "👑 1st Place (Girls Champion)" },
      { name: "Salma Ashraf", place: 2, title: "🏅 4th Place (Girls)" },
      { name: "Haneen Yasser", place: 3, title: "🏅 6th Place (Girls)" },
      { name: "Abdelrahman Mohamed", place: 4, title: "🏅 4th Place (Boys)" },
      { name: "Raphael Robier", place: 5, title: "🏅 5th Place (Boys)" },
      { name: "Omar Ezz", place: 6, title: "🏅 6th Place (Boys)" },
      { name: "Omar Hafez", place: 7, title: "🏅 7th Place (Boys)" },
      { name: "Ahmed Elkodariy", place: 8, title: "🏅 8th Place (Boys)" }
    ]
  },
  {
    id: "hist-2025-nile",
    title: "Nile University Championship",
    type: "Inter-University Championship",
    category: "tournament",
    date: "2025-05-06",
    location: "Nile University",
    image: "/Images/Tournaments/2024-2025/NileUni.jpg",
    description: "6 members represented Zewail City at the Nile University Chess Tournament, bringing home historic achievements including 🥇 1st place in the girls' category.",
    winners: [
      { name: "Bosy Ayman", place: 1, title: "👑 1st Place (Girls Champion)" },
      { name: "Haneen Yasser", place: 4, title: "🏅 4th Place (Girls)" }
    ]
  },
  {
    id: "hist-2026-blitz",
    title: "Fast Clock Blitz Championship 2026",
    type: "Esports Blitz Arena",
    category: "tournament",
    date: "2026-02-15",
    location: "Zone E Arena, Zewail City",
    image: "/Images/Tournaments/2025-2026/EsportsBlitz26.jpg",
    description: "Speed chess championship testing rapid tactical calculation and fast-clock mastery.",
    winners: [
      { name: "Abdelrahman Mohamed", place: 1, title: "🥇 Champion" },
      { name: "Mazen Ayman", place: 2, title: "🥈 2nd Place" },
      { name: "Omar Hafez", place: 3, title: "🥉 3rd Place" }
    ]
  },
  {
    id: "hist-2026-ramadan",
    title: "Ramadan Knockout Tournament 2026",
    type: "Rapid Knockout",
    category: "tournament",
    date: "2026-03-25",
    location: "Academic Building, Zewail City",
    image: "/Images/Tournaments/2025-2026/RamadanKnockout26.jpg",
    description: "Annual Ramadan nighttime rapid knockout championship bringing together campus competitors.",
    winners: [
      { name: "Omar Ezz", place: 1, title: "🥇 Champion" },
      { name: "Omar Hafez", place: 2, title: "🥈 Runner-up" },
      { name: "Abdelwahab Hamdi", place: 3, title: "🥉 3rd Place" }
    ]
  },
  {
    id: "hist-2025-squad",
    title: "King's Quest Squad Tournament 2025",
    type: "3v3 Team Squad Tournament",
    category: "tournament",
    date: "2025-11-08",
    location: "Academic Palm Tree, Zewail City",
    image: "/Images/Tournaments/2025-2026/SquadTournament25.jpg",
    description: "Flagship 3v3 team championship with squad board pairings across Zewail City.",
    winners: [
      { name: "Ahmed Elkodariy", place: 1, title: "🥇 Squad Champion (Knights - Board 1)" },
      { name: "Omar Hafez", place: 1, title: "🥇 Squad Champion (Knights - Board 2)" },
      { name: "Omar Ezz", place: 1, title: "🥇 Squad Champion (Knights - Board 3)" },
      { name: "Abdelrahman Mohamed", place: 2, title: "🥈 2nd Place Squad (Gambling - Board 1)" },
      { name: "Abdelrahman Mane3", place: 2, title: "🥈 2nd Place Squad (Gambling - Board 2)" },
      { name: "Mohamed Eslam", place: 2, title: "🥈 2nd Place Squad (Gambling - Board 3)" },
      { name: "NourEldin Newer", place: 3, title: "🥉 3rd Place Squad (Epsilon - Board 1)" },
      { name: "Raphael Robier", place: 3, title: "🥉 3rd Place Squad (Epsilon - Board 2)" },
      { name: "Youssef Yasser", place: 3, title: "🥉 3rd Place Squad (Epsilon - Board 3)" }
    ]
  }
];

/**
 * Normalizes a player name for identity comparison: case, spacing, and the
 * student ID that some account names carry ("Farah Ahmed 202500990").
 */
export const normalizeHistoricalPlayerName = (name) => String(name || "")
  .toLowerCase()
  .replace(/\s+/g, " ")
  .trim()
  .replace(/\s+\d{6,}$/, "")
  .trim();

/**
 * Checks whether a registered account is the given historical player.
 *
 * Identity only: an explicit archive link wins, otherwise the names must match
 * exactly once normalized. A partial or reversed substring match is not
 * evidence of identity ("Mohamed Ezz" is not "Salma Hesham Mohamed Ezzat").
 */
export const matchUserToHistoricalPlayer = (user, historicalPlayerName) => {
  if (!user || !historicalPlayerName) return false;

  const hName = normalizeHistoricalPlayerName(historicalPlayerName);
  if (!hName) return false;

  const explicitLink = normalizeHistoricalPlayerName(user.linkedHistoricalName);
  if (explicitLink) return explicitLink === hName;

  return normalizeHistoricalPlayerName(user.name) === hName;
};

/**
 * Given a historical player name (from Hall of Fame or Tournament Timeline),
 * find the registered website account that is that player.
 *
 * A deliberate archive link always beats a name coincidence, so linked accounts
 * are checked first and only then exact name matches.
 */
export const findRegisteredUserForHistoricalPlayer = (historicalPlayerName, registeredUsers = []) => {
  const hName = normalizeHistoricalPlayerName(historicalPlayerName);
  if (!hName || !registeredUsers.length) return null;

  const linked = registeredUsers.find(user => normalizeHistoricalPlayerName(user.linkedHistoricalName) === hName);
  if (linked) return linked;

  return registeredUsers.find(user =>
    !normalizeHistoricalPlayerName(user.linkedHistoricalName) &&
    normalizeHistoricalPlayerName(user.name) === hName
  ) || null;
};

/**
 * Returns all historical tournaments that a user competed in or placed in.
 */
export const getHistoricalTournamentsForUser = (user) => {
  if (!user) return [];

  const matched = [];
  HISTORICAL_TOURNAMENTS.forEach(t => {
    (t.winners || []).forEach(w => {
      if (matchUserToHistoricalPlayer(user, w.name)) {
        matched.push({
          id: t.id,
          title: t.title,
          type: t.type,
          category: t.category || "tournament",
          date: t.date,
          location: t.location,
          image: t.image,
          description: t.description,
          award: w.title,
          place: w.place,
          isChampion: w.place === 1
        });
      }
    });
  });

  return matched;
};

/**
 * Returns authentic tournament honors for a user.
 * Badges are STRICTLY based on real tournament results:
 * - Won tournaments (1st place / champion)
 * - Podium finishes (1st, 2nd, or 3rd place)
 *
 * @param {Object} user - { name, email, linkedHistoricalName }
 * @param {Array} dbTournaments - list of tournaments from API/database
 */
export const getUserTournamentAchievements = (user, dbTournaments = []) => {
  if (!user) {
    return {
      wonTournaments: [],
      podiumTournaments: [],
      isChampion: false,
      isPodium: false,
      primaryBadge: null,
      historicalList: []
    };
  }

  const cleanName = (user.name || "").toLowerCase().trim();
  const cleanEmail = (user.email || "").toLowerCase().trim();

  const wonSet = new Set();
  const podiumSet = new Set();
  const combinedHistoricalMap = new Map();

  // 1. Add static historical timeline tournaments
  const historicalList = getHistoricalTournamentsForUser(user);
  historicalList.forEach(item => {
    if (item.isChampion) {
      wonSet.add(item.title);
    }
    podiumSet.add(`${item.title} (${item.award})`);
    combinedHistoricalMap.set(item.title.toLowerCase().trim(), item);
  });

  // 2. Add live completed tournaments & puzzle arenas
  (dbTournaments || []).forEach(t => {
    const isCompleted = t.status === "Completed" || t.status === "completed" || t.status === "closed" || t.status === "Finished";
    if (!isCompleted) return;

    const tTitle = t.title || "ZC Chess Tournament";
    const tTitleKey = tTitle.toLowerCase().trim();
    const isPuzzle = (t.category === "puzzle") || (t.type || "").toLowerCase().includes("puzzle") || (t.type || "").toLowerCase().includes("tactic");

    let isUserParticipant = false;
    let userPlace = t.userResult?.place || null;
    let userRankStr = t.userResult?.rank || "";
    let userScore = t.userResult?.score || "";
    let isChamp = t.userResult?.isChampion || false;

    // Check winner directly
    const winName = (t.winner || "").toLowerCase().trim();
    if (winName && (winName === cleanName || winName === cleanEmail || cleanName.includes(winName))) {
      isChamp = true;
      userPlace = 1;
      userRankStr = "🥇 1st Place Champion";
      isUserParticipant = true;
    }

    // Check podium
    if (Array.isArray(t.podium) && t.podium.length > 0) {
      const podEntry = t.podium.find(p => p.name && (p.name.toLowerCase() === cleanName || p.name.toLowerCase() === cleanEmail));
      if (podEntry) {
        isUserParticipant = true;
        userPlace = podEntry.place || userPlace;
        if (podEntry.points != null && !userScore) userScore = `${podEntry.points} pts`;
        if (userPlace === 1) {
          isChamp = true;
          userRankStr = "🥇 1st Place Champion";
        } else if (userPlace === 2) {
          userRankStr = "🥈 2nd Place";
        } else if (userPlace === 3) {
          userRankStr = "🥉 3rd Place";
        } else if (userPlace) {
          userRankStr = `#${userPlace} Place`;
        }
      }
    }

    // Check registrations / playersList / leaderboard
    const regMatch = Array.isArray(t.registrations) ? t.registrations.some(r => (r.email && r.email.toLowerCase() === cleanEmail) || (r.name && r.name.toLowerCase() === cleanName)) : false;
    const playerMatch = Array.isArray(t.playersList) ? t.playersList.some(p => (typeof p === 'string' ? p.toLowerCase() === cleanName : (p.name && p.name.toLowerCase() === cleanName) || (p.email && p.email.toLowerCase() === cleanEmail))) : false;
    const playersObjMatch = Array.isArray(t.players) ? t.players.some(p => (p.name && p.name.toLowerCase() === cleanName) || (p.email && p.email.toLowerCase() === cleanEmail)) : false;
    const lbMatch = Array.isArray(t.leaderboard) ? t.leaderboard.some(e => (e.email && e.email.toLowerCase() === cleanEmail) || (e.name && e.name.toLowerCase() === cleanName)) : false;

    // A member-keyed read states that this member took part, so the profile can show
    // live-tournament honours without shipping the registration list of everyone else.
    const selfParticipation = t.participated === true;

    if (regMatch || playerMatch || playersObjMatch || lbMatch || selfParticipation) {
      isUserParticipant = true;
    }

    if (isUserParticipant) {
      if (isChamp) {
        wonSet.add(tTitle);
        podiumSet.add(`${tTitle} (🥇 1st Place)`);
      } else if (userPlace && userPlace <= 3) {
        podiumSet.add(`${tTitle} (${userRankStr || `#${userPlace}`})`);
      }

      const awardLabel = userRankStr || (userScore ? `${userScore}` : (isPuzzle ? "Honored Tactician" : "Honored Competitor"));

      // Only add or override if not already in combined map
      if (!combinedHistoricalMap.has(tTitleKey)) {
        combinedHistoricalMap.set(tTitleKey, {
          id: t._id || `event-${Date.now()}`,
          title: tTitle,
          type: t.type || t.format || (isPuzzle ? "Puzzle Tactics Arena" : "Swiss Championship"),
          category: isPuzzle ? "puzzle" : "tournament",
          date: t.startDate || new Date().toISOString().split("T")[0],
          location: t.location || "Zewail City of Science and Technology",
          award: awardLabel,
          place: userPlace || 4,
          score: userScore,
          isChampion: isChamp
        });
      }
    }
  });

  const wonTournaments = Array.from(wonSet);
  const podiumTournaments = Array.from(podiumSet);
  const fullHistoricalList = Array.from(combinedHistoricalMap.values()).sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0));

  let primaryBadge = null;
  if (wonTournaments.length > 1) {
    primaryBadge = `🏆 ${wonTournaments.length}x Tournament Champion`;
  } else if (wonTournaments.length === 1) {
    primaryBadge = `🏆 ${wonTournaments[0]} Champion`;
  } else if (podiumTournaments.length > 0) {
    primaryBadge = `🥈 Podium Finisher`;
  }

  return {
    wonTournaments,
    podiumTournaments,
    isChampion: wonTournaments.length > 0,
    isPodium: podiumTournaments.length > 0,
    primaryBadge,
    historicalList: fullHistoricalList
  };
};
