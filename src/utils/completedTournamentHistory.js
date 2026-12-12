const titleKey = (record) => String(record.title || record.name || "").toLowerCase()
  .replace(/['’]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
const dateKey = (record) => String(record.startDate || "").slice(0, 10);

const sameTournament = (left, right) => {
  if (left._id && right._id && String(left._id) === String(right._id)) return true;
  // Recurring tournaments may have the same title, so only merge title matches on the same date.
  const title = titleKey(left);
  const date = dateKey(left);
  return Boolean(title && date && title === titleKey(right) && date === dateKey(right));
};

export const mergeCompletedTournamentHistory = (archive, live, format = (record) => ({ ...record, category: "tournament" })) => {
  const records = [...archive];
  for (const tournament of live) {
    if (tournament?.status !== "Completed") continue;
    const matchIndex = records.findIndex((record) => record.category === "tournament" && sameTournament(record, tournament));
    const record = format(tournament, records[matchIndex]);
    if (matchIndex === -1) records.push(record);
    else records[matchIndex] = record;
  }
  return records;
};
