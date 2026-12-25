// The two conversion tables of the FIDE Rating Regulations (B.02, effective from
// 1 March 2024, tables 8.1.1 and 8.1.2). The tie-break regulations (C.07, Article 10)
// build Tournament Performance Rating, Perfect Tournament Performance and the averages
// of both on top of them, so they live in one place here and nothing else re-types them.

// Table 8.1.1: fractional score p -> rating difference dp. One row per hundredth.
const SCORE_TO_DP = [
  [1.0, 800], [0.99, 677], [0.98, 589], [0.97, 538], [0.96, 501], [0.95, 470],
  [0.94, 444], [0.93, 422], [0.92, 401], [0.91, 383], [0.90, 366], [0.89, 351],
  [0.88, 336], [0.87, 322], [0.86, 309], [0.85, 296], [0.84, 284], [0.83, 273],
  [0.82, 262], [0.81, 251], [0.80, 240], [0.79, 230], [0.78, 220], [0.77, 211],
  [0.76, 202], [0.75, 193], [0.74, 184], [0.73, 175], [0.72, 166], [0.71, 158],
  [0.70, 149], [0.69, 141], [0.68, 133], [0.67, 125], [0.66, 117], [0.65, 110],
  [0.64, 102], [0.63, 95], [0.62, 87], [0.61, 80], [0.60, 72], [0.59, 65],
  [0.58, 57], [0.57, 50], [0.56, 43], [0.55, 36], [0.54, 29], [0.53, 21],
  [0.52, 14], [0.51, 7], [0.50, 0], [0.49, -7], [0.48, -14], [0.47, -21],
  [0.46, -29], [0.45, -36], [0.44, -43], [0.43, -50], [0.42, -57], [0.41, -65],
  [0.40, -72], [0.39, -80], [0.38, -87], [0.37, -95], [0.36, -102], [0.35, -110],
  [0.34, -117], [0.33, -125], [0.32, -133], [0.31, -141], [0.30, -149], [0.29, -158],
  [0.28, -166], [0.27, -175], [0.26, -184], [0.25, -193], [0.24, -202], [0.23, -211],
  [0.22, -220], [0.21, -230], [0.20, -240], [0.19, -251], [0.18, -262], [0.17, -273],
  [0.16, -284], [0.15, -296], [0.14, -309], [0.13, -322], [0.12, -336], [0.11, -351],
  [0.10, -366], [0.09, -383], [0.08, -401], [0.07, -422], [0.06, -444], [0.05, -470],
  [0.04, -501], [0.03, -538], [0.02, -589], [0.01, -677], [0.00, -800],
];

// Table 8.1.2: difference in rating D -> scoring probability PD of the higher rated
// player. FIDE publishes it in bands, so a difference is scored by the band it falls in.
const DIFFERENCE_TO_PD = [
  [0, 3, 0.50], [4, 10, 0.51], [11, 17, 0.52], [18, 25, 0.53], [26, 32, 0.54],
  [33, 39, 0.55], [40, 46, 0.56], [47, 53, 0.57], [54, 61, 0.58], [62, 68, 0.59],
  [69, 76, 0.60], [77, 83, 0.61], [84, 91, 0.62], [92, 98, 0.63], [99, 106, 0.64],
  [107, 113, 0.65], [114, 121, 0.66], [122, 129, 0.67], [130, 137, 0.68], [138, 145, 0.69],
  [146, 153, 0.70], [154, 162, 0.71], [163, 170, 0.72], [171, 179, 0.73], [180, 188, 0.74],
  [189, 197, 0.75], [198, 206, 0.76], [207, 215, 0.77], [216, 225, 0.78], [226, 235, 0.79],
  [236, 245, 0.80], [246, 256, 0.81], [257, 267, 0.82], [268, 278, 0.83], [279, 290, 0.84],
  [291, 302, 0.85], [303, 315, 0.86], [316, 328, 0.87], [329, 344, 0.88], [345, 357, 0.89],
  [358, 374, 0.90], [375, 391, 0.91], [392, 411, 0.92], [412, 432, 0.93], [433, 456, 0.94],
  [457, 484, 0.95], [485, 517, 0.96], [518, 559, 0.97], [560, 619, 0.98], [620, 735, 0.99],
  [736, Infinity, 1.00],
];

// dp for a fractional score. A score that is not a whole hundredth (2/3, say) is
// interpolated between the two rows it falls between, which is how the published
// calculators read the table.
const dpFromScore = (score) => {
  const p = Math.min(1, Math.max(0, Number(score) || 0));
  const rows = SCORE_TO_DP;
  for (let i = 0; i < rows.length; i += 1) {
    const [rowScore, rowDp] = rows[i];
    if (Math.abs(p - rowScore) < 1e-9) return rowDp;
    if (p > rowScore) {
      // rows are descending; p sits between this row and the previous one
      const [upperScore, upperDp] = rows[Math.max(0, i - 1)];
      const span = upperScore - rowScore;
      if (span <= 0) return rowDp;
      const weight = (p - rowScore) / span;
      return rowDp + (upperDp - rowDp) * weight;
    }
  }
  return -800;
};

// Scoring probability of a player rated `difference` above the opponent, by the bands
// of table 8.1.2. Negative differences mirror the table.
const expectedScore = (difference) => {
  const d = Math.abs(Number(difference) || 0);
  let probability = 1;
  for (const [low, high, value] of DIFFERENCE_TO_PD) {
    if (d >= low && d <= high) { probability = value; break; }
  }
  return difference >= 0 ? probability : 1 - probability;
};

module.exports = { SCORE_TO_DP, DIFFERENCE_TO_PD, dpFromScore, expectedScore };
