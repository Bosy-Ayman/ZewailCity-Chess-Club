// Tournament writes: the round generation, the match reminders, and removing a round or a
// player. Moved out of server.js unchanged: same paths, same capability gates, same response
// shapes, same pairing notices. Models and server-local helpers are injected.

function registerTournamentWriteRoutes(app, deps) {
  const {
    Tournament, TournamentPrediction, requireCapability, clearCache, isMockId,
    getMockTournament, getMatchWinner, getMatchLoser, namesMatch, findClosestName,
    notifyTournamentPairings, send15MinuteMatchReminder
  } = deps;
  // POST: Manually dispatch 15-minute match reminder for a specific match
  app.post('/api/tournaments/:id/matches/:matchId/send-15min-reminder', requireCapability('tournament.manage'), async (req, res) => {
    try {
      const tournament = await Tournament.findById(req.params.id);
      if (!tournament) return res.status(404).json({ error: "Tournament not found" });

      const matchIndex = tournament.matches.findIndex(m => String(m._id) === String(req.params.matchId));
      if (matchIndex === -1) return res.status(404).json({ error: "Match not found" });

      const match = tournament.matches[matchIndex];
      const success = await send15MinuteMatchReminder(tournament, match, matchIndex + 1);
      if (!success) {
        return res.status(400).json({ error: "Cannot send reminder for an unresolved or BYE match" });
      }

      match.reminderSent15Min = true;
      await tournament.save();

      res.json({ message: "⏰ 15-minute game reminder dispatched successfully via Email and In-App notification!", data: match });
    } catch (error) {
      res.status(500).json({ error: "Failed to dispatch reminder" });
    }
  });

  // DELETE: clear/reset all matches for a tournament (allows restarting bracket)
  app.delete('/api/tournaments/:id/matches', requireCapability('tournament.manage'), async (req, res) => {
    try {
      const tournament = await Tournament.findById(req.params.id);
      if (!tournament) return res.status(404).json({ error: "Tournament not found" });

      // The boards are gone, so their pending reminders go with them: nothing is left to
      // remind anybody about, and a re-drawn board is announced as a new board.
      tournament.matches = [];
      tournament.winner = null;
      tournament.status = "Upcoming";
      tournament.predictionEmailNoticeKeys = [];
      tournament.dailyPairingPngNoticeKeys = [];
      await tournament.save();
      await TournamentPrediction.deleteMany({ tournamentId: tournament._id });
      res.json({ message: "Tournament matches reset successfully!", data: tournament });
    } catch (error) {
      res.status(500).json({ error: 'Server error resetting tournament matches' });
    }
  });

  // POST: generate next round Swiss pairings automatically (FIDE-compliant)
  app.post('/api/tournaments/:id/generate-swiss-round', requireCapability('tournament.manage'), async (req, res) => {
    try {
      const tournament = isMockId(req.params.id) ? getMockTournament(req.params.id) : await Tournament.findById(req.params.id);
      if (!tournament) return res.status(404).json({ error: "Tournament not found" });

      const allPlayers = tournament.playersList || [];
      const existingMatches = tournament.matches || [];

      // Block if any existing matches are still Pending
      const pendingMatches = existingMatches.filter(m => !m.result || m.result === "Pending");
      if (pendingMatches.length > 0) {
        const maxR = Math.max(...existingMatches.map(m => m.round || 1));
        const pendingBoards = pendingMatches.map(m => `${m.white} vs ${m.black}`).slice(0, 3).join(", ");
        const moreCount = pendingMatches.length > 3 ? ` (+ ${pendingMatches.length - 3} more)` : "";
        return res.status(400).json({ 
          error: `Cannot generate next round. There are still ${pendingMatches.length} pending match(es) in Round ${maxR} [${pendingBoards}${moreCount}]. Please record all match results first!` 
        });
      }

      const maxRound = existingMatches.reduce((max, m) => Math.max(max, m.round || 1), 0);
      const nextRound = maxRound + 1;
      const players = allPlayers.filter(player => Number(player.eligibleFromRound || 1) <= nextRound);
      const minPlayersRequired = 2;
      if (players.length < minPlayersRequired) {
        return res.status(400).json({ error: `Not enough eligible players for Round ${nextRound}. Currently eligible: ${players.length}` });
      }

      // ---- Enforce planned rounds cap (Swiss only) ----
      if (tournament.rounds && tournament.rounds > 0 && nextRound > tournament.rounds) {
        return res.status(400).json({
          error: `Tournament is complete! All ${tournament.rounds} planned rounds have been played.`
        });
      }

      // ---- Build player stats map (FIDE-style) ----
      const statsMap = {};
      players.forEach(p => {
        statsMap[p.name] = {
          name: p.name,
          rating: p.rating || 1500,
          points: 0,
          colorsPlayed: [],   // 'w' or 'b' per round
          opponents: [],      // names of past opponents
          byeReceived: false  // FIDE: only one bye per player
        };
      });

      // Parse all historical match results (only update active players in statsMap)
      existingMatches.forEach(m => {
        const isWhiteBye = m.black === "BYE";
        const whiteName = (m.white || "").trim().toLowerCase();
        const blackName = (m.black || "").trim().toLowerCase();

        // Find active player keys in statsMap (case-insensitive)
        const whiteKey = Object.keys(statsMap).find(k => k.trim().toLowerCase() === whiteName);
        const blackKey = !isWhiteBye ? Object.keys(statsMap).find(k => k.trim().toLowerCase() === blackName) : null;

        if (isWhiteBye) {
          if (whiteKey) {
            statsMap[whiteKey].points += 1;
            statsMap[whiteKey].byeReceived = true;
          }
          return; // Don't record color or opponent for BYE
        }

        const result = String(m.result || '').trim().toLowerCase();
        const whiteForfeitWin = result === '1-0f' || result === '1 - 0f';
        const blackForfeitWin = result === '0-1f' || result === '0 - 1f';
        const doubleForfeit = result === '0-0' || result === '0 - 0';
        const playedOverTheBoard = !whiteForfeitWin && !blackForfeitWin && !doubleForfeit && result !== 'pending' && result !== '';

        // FIDE treats unplayed rounds as having no opponent or colour history.
        if (playedOverTheBoard) {
          if (whiteKey) {
            statsMap[whiteKey].opponents.push(m.black);
            statsMap[whiteKey].colorsPlayed.push('w');
          }
          if (blackKey) {
            statsMap[blackKey].opponents.push(m.white);
            statsMap[blackKey].colorsPlayed.push('b');
          }
        }

        if (m.result === "1-0" || m.result === "1 - 0" || whiteForfeitWin) {
          if (whiteKey) statsMap[whiteKey].points += 1;
          if (whiteKey && whiteForfeitWin) statsMap[whiteKey].byeReceived = true;
        } else if (m.result === "0-1" || m.result === "0 - 1" || blackForfeitWin) {
          if (blackKey) statsMap[blackKey].points += 1;
          if (blackKey && blackForfeitWin) statsMap[blackKey].byeReceived = true;
        } else if (m.result === "1/2-1/2" || m.result === "½ - ½" || m.result === "Draw") {
          if (whiteKey) statsMap[whiteKey].points += 0.5;
          if (blackKey) statsMap[blackKey].points += 0.5;
        }
      });

      // ---- Helper: determine preferred color for a player ----
      const preferredColor = (player) => {
        const w = player.colorsPlayed.filter(c => c === 'w').length;
        const b = player.colorsPlayed.filter(c => c === 'b').length;
        // If last two colors are the same, must switch
        const last2 = player.colorsPlayed.slice(-2);
        if (last2.length === 2 && last2[0] === last2[1]) {
          return last2[0] === 'w' ? 'b' : 'w'; // Must switch
        }
        if (w > b) return 'b';
        if (b > w) return 'w';
        // Equal: prefer alternating from last color
        const lastColor = player.colorsPlayed[player.colorsPlayed.length - 1];
        return lastColor === 'w' ? 'b' : 'w';
      };

      // ---- Helper: detect if assigning a color would violate three-color-streak rule ----
      const wouldViolateColorStreak = (player, assignedColor) => {
        const last2 = player.colorsPlayed.slice(-2);
        if (last2.length === 2 && last2[0] === last2[1] && last2[0] === assignedColor) {
          return true; // Would create three in a row
        }
        return false;
      };

      // ---- Helper: check if two players can be paired ----
      const canPair = (p1, p2) => {
        if (p1.name === p2.name) return false;
        if (p1.opponents.includes(p2.name)) return false; // Rematch not allowed
        return true;
      };

      // ---- Sort players by points desc, then rating desc ----
      let available = Object.values(statsMap).sort((a, b) => {
        if (b.points !== a.points) return b.points - a.points;
        return b.rating - a.rating;
      });

      // ---- FIDE BYE Rule: give BYE to lowest-ranked eligible player if odd count ----
      const newMatches = [];
      let byePlayer = null;

      if (available.length % 2 !== 0) {
        // Find the lowest-ranked player who has NOT yet received a BYE
        for (let i = available.length - 1; i >= 0; i--) {
          if (!available[i].byeReceived) {
            byePlayer = available[i];
            available.splice(i, 1);
            break;
          }
        }
        // If all have had a BYE, give to lowest-ranked regardless
        if (!byePlayer) {
          byePlayer = available[available.length - 1];
          available.pop();
        }
      }

      // ---- Dutch System-inspired pairing: pair within score groups ----
      // Group players by points
      const groups = {};
      available.forEach(p => {
        const key = p.points;
        if (!groups[key]) groups[key] = [];
        groups[key].push(p);
      });

      const scoreGroupsSorted = Object.keys(groups).map(Number).sort((a, b) => b - a);
    
      const paired = new Set();
      const unpaired = [];

      for (const score of scoreGroupsSorted) {
        const group = groups[score];
        const toProcess = [...unpaired, ...group];
        unpaired.length = 0;

        // Try to pair within group (floaters from higher group pair with top of this group)
        for (let i = 0; i < toProcess.length; i++) {
          if (paired.has(toProcess[i].name)) continue;
          let partnered = false;
          for (let j = i + 1; j < toProcess.length; j++) {
            if (paired.has(toProcess[j].name)) continue;
            if (canPair(toProcess[i], toProcess[j])) {
              // Helper: assign colors with strict FIDE streak constraint enforcement
              const assignColorsStrict = (playerA, playerB) => {
                const aCannotWhite = wouldViolateColorStreak(playerA, 'w');
                const aCannotBlack = wouldViolateColorStreak(playerA, 'b');
                const bCannotWhite = wouldViolateColorStreak(playerB, 'w');
                const bCannotBlack = wouldViolateColorStreak(playerB, 'b');

                // Hard constraint checks first:
                if (aCannotWhite && !bCannotWhite && !aCannotBlack) {
                  return { white: playerB.name, black: playerA.name };
                }
                if (bCannotWhite && !aCannotWhite && !bCannotBlack) {
                  return { white: playerA.name, black: playerB.name };
                }
                if (aCannotBlack && !bCannotBlack && !aCannotWhite) {
                  return { white: playerA.name, black: playerB.name };
                }
                if (bCannotBlack && !aCannotBlack && !bCannotWhite) {
                  return { white: playerB.name, black: playerA.name };
                }

                // Standard preference logic
                const prefA = preferredColor(playerA);
                const prefB = preferredColor(playerB);

                if (prefA === 'w' && prefB !== 'w') {
                  return { white: playerA.name, black: playerB.name };
                }
                if (prefB === 'w' && prefA !== 'w') {
                  return { white: playerB.name, black: playerA.name };
                }
                if (prefA === 'w' && prefB === 'w') {
                  // Both want white: higher rated gets white if no violation
                  const aHigher = playerA.rating >= playerB.rating;
                  return aHigher
                    ? { white: playerA.name, black: playerB.name }
                    : { white: playerB.name, black: playerA.name };
                }
                // Both want black: lower rated gets black; higher rated gets white
                const aHigher = playerA.rating >= playerB.rating;
                return aHigher
                  ? { white: playerA.name, black: playerB.name }
                  : { white: playerB.name, black: playerA.name };
              };

              const assigned = assignColorsStrict(toProcess[i], toProcess[j]);
              let white = assigned.white;
              let black = assigned.black;

              newMatches.push({ round: nextRound, white, black, result: "Pending" });
              paired.add(toProcess[i].name);
              paired.add(toProcess[j].name);
              partnered = true;
              break;
            }
          }
          if (!partnered) {
            // Float down to next score group
            unpaired.push(toProcess[i]);
          }
        }
      }

      // Handle any remaining unpaired players (last resort: ignore rematch restriction)
      // FIDE: color streak constraint is still a hard rule even in last-resort pairings
      const remainingPlayers = unpaired.filter(p => !paired.has(p.name));
      for (let i = 0; i + 1 < remainingPlayers.length; i += 2) {
        const p1 = remainingPlayers[i];
        const p2 = remainingPlayers[i + 1];
        const p1Pref = preferredColor(p1);
        const p2Pref = preferredColor(p2);

        let white, black;
        // Initial assignment based on color preference
        if (p1Pref === 'w') {
          white = p1.name; black = p2.name;
        } else {
          white = p2.name; black = p1.name;
        }

        // Override if hard FIDE streak constraint is violated
        const whitePlayer = white === p1.name ? p1 : p2;
        const blackPlayer = black === p1.name ? p1 : p2;
        if (wouldViolateColorStreak(whitePlayer, 'w') || wouldViolateColorStreak(blackPlayer, 'b')) {
          // Reverse colors to fix the violation
          const temp = white;
          white = black;
          black = temp;
        }

        newMatches.push({ round: nextRound, white, black, result: "Pending" });
      }

      // ---- Add BYE match (BYE player gets 1 point automatically) ----
      if (byePlayer) {
        newMatches.push({
          round: nextRound,
          white: byePlayer.name,
          black: "BYE",
          result: "1-0" // FIDE: BYE counts as a full-point win
        });
      }

      tournament.matches.push(...newMatches);
      await tournament.save();

      // 🔔 Automated tournament match pairing alert dispatch
      if (!tournament.isMock) {
        notifyTournamentPairings(tournament, newMatches).catch(e => console.warn('Pairing alert error:', e.message));
      }

      const byeMsg = byePlayer ? ` Player "${byePlayer.name}" receives a BYE (+1 pt).` : '';
      res.json({ message: `Round ${nextRound} FIDE Swiss pairings generated successfully!${byeMsg}`, data: tournament });
    } catch (error) {
      res.status(500).json({ error: 'Server error generating Swiss pairings' });
    }
  });


  // Helper to determine match winner across single-game, 2-game match, and Armageddon results
  const getKnockoutSeedOrder = (size) => {
    let roundsCount = Math.log2(size) - 1;
    let order = [1, 2];
    for (let r = 0; r < roundsCount; r++) {
      const nextOrder = [];
      const sum = (order.length * 2) + 1;
      for (let j = 0; j < order.length; j++) {
        nextOrder.push(order[j]);
        nextOrder.push(sum - order[j]);
      }
      order = nextOrder;
    }
    return order;
  };

  // POST: generate initial or subsequent Knockout round pairings automatically
  app.post('/api/tournaments/:id/generate-knockout-round', requireCapability('tournament.manage'), async (req, res) => {
    try {
      const { shuffle } = req.body;
      const tournament = await Tournament.findById(req.params.id);
      if (!tournament) return res.status(404).json({ error: "Tournament not found" });

      const existingMatches = tournament.matches || [];
    
      // CASE 1: Initialize Round 1 Bracket
      if (existingMatches.length === 0) {
        const players = tournament.playersList || [];
        if (players.length < 2) {
          return res.status(400).json({ error: "At least 2 players are required to generate a bracket." });
        }

        let list = [...players];
        if (shuffle) {
          // Fisher-Yates Shuffle
          for (let i = list.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [list[i], list[j]] = [list[j], list[i]];
          }
        } else {
          // Seeded by Rating
          list.sort((a, b) => (b.rating || 1500) - (a.rating || 1500));
        }

        // Bracket size is next power of 2 >= n (minimum 2)
        const n = list.length;
        let bracketSize = 2;
        while (bracketSize < n) {
          bracketSize *= 2;
        }

        const isDoubleElim = tournament.type === "Double Elimination";
        const totalRounds = Math.log2(bracketSize);
        const bracketOrder = getKnockoutSeedOrder(bracketSize);
        const newMatches = [];
        const matchCount = bracketSize / 2;

        // 1. Generate Round 1 matches
        const round1Matches = [];
        for (let i = 0; i < matchCount; i++) {
          const seedA = bracketOrder[i * 2];
          const seedB = bracketOrder[i * 2 + 1];
          const playerA = seedA <= n ? list[seedA - 1].name : "BYE";
          const playerB = seedB <= n ? list[seedB - 1].name : "BYE";

          let result = "Pending";
          if (playerA === "BYE" && playerB !== "BYE") {
            result = "0-1"; // Automatic bye win for Black
          } else if (playerB === "BYE" && playerA !== "BYE") {
            result = "1-0"; // Automatic bye win for White
          }

          const mObj = {
            round: 1,
            white: playerA,
            black: playerB,
            bracket: isDoubleElim ? "upper" : undefined,
            result: result
          };
          round1Matches.push(mObj);
        }
        newMatches.push(...round1Matches);

        // 2. Pre-generate all subsequent rounds (Round 2 through Finals) for Single Elimination
        // so the complete Challonge elimination tree is immediately visible from the start!
        if (!isDoubleElim && totalRounds > 1) {
          let prevMatches = round1Matches;
          for (let r = 2; r <= totalRounds; r++) {
            const currCount = prevMatches.length / 2;
            const currMatches = [];
            for (let i = 0; i < currCount; i++) {
              const feeder1 = prevMatches[i * 2];
              const feeder2 = prevMatches[i * 2 + 1];

              const feeder1Winner = getMatchWinner(feeder1.result, feeder1.white, feeder1.black);
              const feeder2Winner = getMatchWinner(feeder2.result, feeder2.white, feeder2.black);

              const whiteName = (feeder1Winner && feeder1Winner !== "BYE") 
                ? feeder1Winner 
                : `Winner of R${r - 1}-M${i * 2 + 1}`;
            
              const blackName = (feeder2Winner && feeder2Winner !== "BYE") 
                ? feeder2Winner 
                : `Winner of R${r - 1}-M${i * 2 + 2}`;

              currMatches.push({
                round: r,
                white: whiteName,
                black: blackName,
                bracket: "upper",
                result: "Pending"
              });
            }
            newMatches.push(...currMatches);
            prevMatches = currMatches;
          }
        }

        tournament.matches.push(...newMatches);
        await tournament.save();

        // 🔔 Automated knockout pairing alerts
        notifyTournamentPairings(tournament, newMatches).catch(e => console.warn('Knockout pairing alert error:', e.message));

        return res.json({ message: "Knockout tournament tree generated successfully!", data: tournament });
      }

      // CASE 2: Advance to Next Round (Round 2, 3, etc.)
      // For single elimination, if the tree was already pre-generated, verify feeder progression
      if (tournament.type !== "Double Elimination") {
        const allM = tournament.matches || [];
        const uMax = allM.reduce((max, m) => Math.max(max, m.round || 1), 0);
        const uLast = allM.filter(m => (!m.bracket || m.bracket === "upper") && m.round === uMax);
      
        if (uLast.length === 1 && uLast[0].result && uLast[0].result !== "Pending") {
          const finalWinner = getMatchWinner(uLast[0].result, uLast[0].white, uLast[0].black);
          if (finalWinner && tournament.winner !== finalWinner) {
            tournament.winner = finalWinner;
            tournament.status = "Completed";
            await tournament.save();
          }
          return res.status(400).json({ error: "The tournament is already completed! The Grand Finals match is finished.", winner: finalWinner });
        }

        // If matches exist across multiple rounds, check if all pending feeder slots can be refreshed
        let updatedCount = 0;
        for (let r = 1; r < uMax; r++) {
          const currRMatches = allM.filter(m => (!m.bracket || m.bracket === "upper") && m.round === r);
          const nextRMatches = allM.filter(m => (!m.bracket || m.bracket === "upper") && m.round === r + 1);

          currRMatches.forEach((m, mIdx) => {
            if (m.result && m.result !== "Pending") {
              const winner = getMatchWinner(m.result, m.white, m.black);
              const targetIdx = Math.floor(mIdx / 2);
              const targetMatch = nextRMatches[targetIdx];
              if (targetMatch && winner && winner !== "BYE") {
                if (mIdx % 2 === 0 && targetMatch.white !== winner) {
                  targetMatch.white = winner;
                  updatedCount++;
                } else if (mIdx % 2 === 1 && targetMatch.black !== winner) {
                  targetMatch.black = winner;
                  updatedCount++;
                }
              }
            }
          });
        }

        if (updatedCount > 0) {
          await tournament.save();
          return res.json({ message: "Tournament bracket matchups updated successfully!", data: tournament });
        }

        const pendingMatches = existingMatches.filter(m => !m.result || m.result === "Pending");
        if (pendingMatches.length > 0) {
          return res.status(400).json({ 
            error: `Cannot advance further. There are still ${pendingMatches.length} pending match(es) waiting to be scored.` 
          });
        }
        return res.json({ message: "Tournament bracket tree is fully generated and up to date!", data: tournament });
      }

      // Check if any existing matches are still Pending
      const pendingMatches = existingMatches.filter(m => !m.result || m.result === "Pending");
      if (pendingMatches.length > 0) {
        return res.status(400).json({ 
          error: `Cannot generate next round. There are still ${pendingMatches.length} pending match(es) in the current round.` 
        });
      }

      const isDoubleElim = tournament.type === "Double Elimination";
      const newMatches = [];

      const upperMatches = existingMatches.filter(m => !m.bracket || m.bracket === "upper");
      const lowerMatches = existingMatches.filter(m => m.bracket === "lower");
      const gfMatches = existingMatches.filter(m => m.bracket === "grand_finals");
      const gfrMatches = existingMatches.filter(m => m.bracket === "grand_finals_reset");

      const uMax = upperMatches.reduce((max, m) => Math.max(max, m.round || 1), 0);
      const lMax = lowerMatches.reduce((max, m) => Math.max(max, m.round || 1), 0);

      const uLast = upperMatches.filter(m => m.round === uMax);
      const lLast = lowerMatches.filter(m => m.round === lMax);

      const getWinners = (matches) => matches.map(m => getMatchWinner(m.result, m.white, m.black) || m.white);
      const getLosers = (matches) => matches.map(m => getMatchLoser(m.result, m.white, m.black) || m.black);

      // Handle Grand Finals completion
      if (isDoubleElim && gfMatches.length > 0) {
         if (gfrMatches.length > 0) {
           return res.status(400).json({ error: "The tournament is fully completed! Grand Finals Reset is finished." });
         }
         const gf = gfMatches[0];
         // Did the lower bracket winner (black) win?
         if (getMatchWinner(gf.result, gf.white, gf.black) === gf.black) {
           newMatches.push({ round: 1, white: gf.white, black: gf.black, bracket: "grand_finals_reset", result: "Pending" });
           tournament.matches.push(...newMatches);
           await tournament.save();
           return res.json({ message: "Grand Finals Reset generated!", data: tournament });
         } else {
           return res.status(400).json({ error: "The tournament is fully completed! Upper Bracket Champion won the Grand Finals." });
         }
      }

      if (!isDoubleElim && uLast.length === 1) {
         const finalWinner = getWinners(uLast)[0];
         if (finalWinner && tournament.winner !== finalWinner) {
           tournament.winner = finalWinner;
           tournament.status = "Completed";
           await tournament.save();
         }
         return res.status(400).json({ error: "The tournament is already completed! The Grand Finals match is finished.", winner: finalWinner });
      }

      // Double Elim: Are we ready for Grand Finals?
      // Upper must have 1 winner. Lower must have 1 winner AND have played the max possible rounds.
      const expectedMaxLowerRounds = Math.max(1, 2 * uMax - 2);
      if (isDoubleElim && uLast.length === 1 && lMax === expectedMaxLowerRounds && lLast.length === 1) {
         const upperWinner = getWinners(uLast)[0];
         const lowerWinner = getWinners(lLast)[0];
         newMatches.push({ round: 1, white: upperWinner, black: lowerWinner, bracket: "grand_finals", result: "Pending" });
         tournament.matches.push(...newMatches);
         await tournament.save();
         return res.json({ message: "Grand Finals generated!", data: tournament });
      }

      // Otherwise, advance brackets
      let generatedSomething = false;

      // Advance Upper Bracket
      if (uLast.length > 1) {
        const uWinners = getWinners(uLast);
        const nextU = uMax + 1;
        const wCount = uWinners.length;
        const halfW = Math.floor(wCount / 2);
        for (let i = 0; i < halfW; i++) {
          newMatches.push({ 
            round: nextU, 
            white: uWinners[i * 2], 
            black: uWinners[i * 2 + 1], 
            bracket: isDoubleElim ? "upper" : undefined, 
            result: "Pending" 
          });
        }
        if (wCount % 2 !== 0) {
          newMatches.push({ 
            round: nextU, 
            white: uWinners[wCount - 1], 
            black: "BYE", 
            bracket: isDoubleElim ? "upper" : undefined, 
            result: "1-0" 
          });
        }
        generatedSomething = true;
      }

      // Advance Lower Bracket (Double Elim only)
      if (isDoubleElim) {
        const nextL = lMax + 1;
      
        // Determine if nextL requires upper bracket losers
        let dropInUpperRound = null;
        if (nextL === 1) {
          dropInUpperRound = 1;
        } else if (nextL % 2 === 0) {
          dropInUpperRound = (nextL + 2) / 2;
        }

        if (dropInUpperRound) {
          // Drop-in round: Lower bracket survivors vs Upper bracket losers
          // Make sure Upper round `dropInUpperRound` is completed!
          if (uMax >= dropInUpperRound) {
             const dropMatches = upperMatches.filter(m => m.round === dropInUpperRound);
             const drops = getLosers(dropMatches).filter(p => p !== "BYE"); // ignore byes
             const survivors = lMax > 0 ? getWinners(lLast) : [];
           
             let pool = nextL === 1 ? drops : [...survivors, ...drops];
           
             if (pool.length > 0) {
               const half = Math.floor(pool.length / 2);
               for (let i = 0; i < half; i++) {
                 newMatches.push({ round: nextL, white: pool[i], black: pool[pool.length - 1 - i], bracket: "lower", result: "Pending" });
               }
               if (pool.length % 2 !== 0) {
                 newMatches.push({ round: nextL, white: pool[half], black: "BYE", bracket: "lower", result: "1-0" });
               }
               generatedSomething = true;
             }
          }
        } else {
          // Normal lower round: survivors play each other
          if (lMax > 0 && lLast.length > 1) { 
             const survivors = getWinners(lLast);
             const half = Math.floor(survivors.length / 2);
             for (let i = 0; i < half; i++) {
               newMatches.push({ round: nextL, white: survivors[i * 2], black: survivors[i * 2 + 1], bracket: "lower", result: "Pending" });
             }
             if (survivors.length % 2 !== 0) {
               newMatches.push({ round: nextL, white: survivors[survivors.length - 1], black: "BYE", bracket: "lower", result: "1-0" });
             }
             generatedSomething = true;
          }
        }
      }

      if (!generatedSomething) {
         return res.status(400).json({ error: "Cannot generate matches at this time. Wait for more matches to finish." });
      }

      tournament.matches.push(...newMatches);
      await tournament.save();

      // 🔔 Automated knockout pairing alerts
      notifyTournamentPairings(tournament, newMatches).catch(e => console.warn('Knockout pairing alert error:', e.message));

      return res.json({ message: "Next Knockout round(s) generated successfully!", data: tournament });
    } catch (error) {
      res.status(500).json({ error: 'Server error generating next Knockout round' });
    }
  });

  // DELETE: rollback the last generated round of matches (Swiss or Knockout)
  app.delete('/api/tournaments/:id/rounds/last', requireCapability('tournament.manage'), async (req, res) => {
    try {
      const tournament = await Tournament.findById(req.params.id);
      if (!tournament) return res.status(404).json({ error: "Tournament not found" });

      const matches = tournament.matches || [];
      if (matches.length === 0) {
        return res.status(400).json({ error: "No rounds to rollback." });
      }

      // Find highest round number
      const maxRound = matches.reduce((max, m) => Math.max(max, m.round || 1), 0);

      // Remove all matches belonging to the highest round
      const removedMatchIds = matches
        .filter(match => Number(match.round) === maxRound)
        .map(match => String(match._id));
      tournament.matches = matches.filter(m => m.round !== maxRound);
      tournament.predictionEmailNoticeKeys = (tournament.predictionEmailNoticeKeys || [])
        .filter(key => !String(key).startsWith(`${maxRound}:`));
      await tournament.save();
      if (removedMatchIds.length > 0) {
        await TournamentPrediction.deleteMany({
          tournamentId: tournament._id,
          matchId: { $in: removedMatchIds }
        });
      }

      res.json({ message: `Successfully rolled back Round ${maxRound}!`, data: tournament });
    } catch (error) {
      res.status(500).json({ error: 'Server error rolling back round' });
    }
  });

  // DELETE: remove a player from the tournament
  app.delete('/api/tournaments/:id/players/:playerName', requireCapability('tournament.manage'), async (req, res) => {
    try {
      const tournament = await Tournament.findById(req.params.id);
      if (!tournament) return res.status(404).json({ error: "Tournament not found" });

      const normalizePlayerKey = (val) => String(val || "").replace(/\s+/g, " ").trim().toLowerCase();
      // Express already decodes path params, but accept the raw form too so a still-encoded
      // name (or one containing a literal %) can never silently mismatch.
      const targetNames = new Set();
      [req.params.playerName || "", req.query.name || ""].forEach((raw) => {
        targetNames.add(normalizePlayerKey(raw));
        try {
          targetNames.add(normalizePlayerKey(decodeURIComponent(raw)));
        } catch (e) {
          // Malformed percent-encoding: the raw form is already registered above.
        }
      });
      const target = req.params.playerName || "";
      const isTargetName = (val) => targetNames.has(normalizePlayerKey(val)) || namesMatch(val, target);

      // 1. Remove from playersList (case-insensitive, whitespace-normalized)
      const initialPlayersList = tournament.playersList || [];
      const initialPlayersListLen = initialPlayersList.length;
      tournament.playersList = initialPlayersList.filter(
        p => !isTargetName(typeof p === 'string' ? p : p?.name)
      );
      const removedPlayerRows = initialPlayersListLen - tournament.playersList.length;

      // 2. Remove from registrations (case-insensitive by name or email)
      const initialRegistrationsLen = (tournament.registrations || []).length;
      tournament.registrations = (tournament.registrations || []).filter(
        r => !isTargetName(r?.name) && !isTargetName(r?.email)
      );
      const removedRegistrationRows = initialRegistrationsLen - tournament.registrations.length;

      // Never report a removal that did not happen: this used to answer "Successfully
      // removed player ..." even when the filters above matched nothing.
      if (removedPlayerRows === 0 && removedRegistrationRows === 0) {
        // Report the stored name instead of leaving the admin to guess why nothing matched.
        // Staff-only: this route already requires tournament staff.
        const roster = (initialPlayersList || []).map((p) => (typeof p === 'string' ? p : p?.name));
        const closest = findClosestName(roster, req.params.playerName);
        return res.status(404).json({
          error: 'No player matching "' + req.params.playerName + '" is registered in this tournament.'
            + (closest ? ' The saved name is "' + closest + '". Reload and try again.' : ' The list may be out of date — reload and try again.'),
          closestMatch: closest,
          requestedName: req.params.playerName,
          rosterNames: roster
        });
      }

      // Remember who was removed. The GET below rebuilds roster rows from registrations, so
      // this is what stops a removed player reappearing with a different name spelling.
      const removedDisplayNames = initialPlayersList
        .map(p => (typeof p === 'string' ? p : p?.name))
        .filter(name => name && isTargetName(name));
      const tombstones = [...new Set([...(tournament.removedPlayers || []), ...removedDisplayNames])];
      tournament.removedPlayers = tombstones;

      // 3. Keep player count in sync
      tournament.players = tournament.playersList.length;
    
    
      // 4. Clean up pending matches involving the removed player in the current round
      const matches = tournament.matches || [];
      const maxRound = matches.reduce((max, m) => Math.max(max, m.round || 1), 0);
      tournament.matches = matches.filter(m => {
        const isTargetWhite = isTargetName(m.white);
        const isTargetBlack = isTargetName(m.black);

        if (!isTargetWhite && !isTargetBlack) return true;

        // Keep past finished matches intact for tournament history and tiebreaks
        if (m.round < maxRound && m.result && m.result !== "Pending") {
          return true;
        }

        // If removed player had a BYE, discard that match
        if (isTargetWhite && m.black === "BYE") {
          return false;
        }

        // If it is a pending match in the current round, award forfeit win to attending opponent
        if (!m.result || m.result === "Pending") {
          if (isTargetWhite) {
            m.result = "0-1";
            return true;
          } else if (isTargetBlack) {
            m.result = "1-0";
            return true;
          }
        }

        return true;
      });

      // Clear server cache so frontend updates immediately. 'tournaments' was a dead key:
      // the tournaments list is cached as 'tournaments_all', so removals stayed on screen.
      clearCache('tournaments_all');
      clearCache('tournament_live');

      await tournament.save();
      res.json({ message: `Successfully removed player ${req.params.playerName}!`, data: tournament });
    } catch (error) {
      res.status(500).json({ error: 'Server error removing player' });
    }
  });
}

module.exports = { registerTournamentWriteRoutes };
