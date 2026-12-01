export const isKnockoutTournament = (type) => {
  const normalizedType = String(type || "").toLowerCase();
  return normalizedType.includes("knockout") || normalizedType.includes("elimination");
};
