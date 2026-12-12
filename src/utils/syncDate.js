// The line under a Club Top Players rating.
//
// Empty when there is no date to show, so the card prints nothing rather than a placeholder.
// "Sync date unavailable" read as a fault in the club's data; all it meant was that this
// rating arrived through a path that did not stamp the date.
export const formatSyncDate = (isoString) => {
  if (!isoString) return "";
  const parsed = new Date(isoString);
  if (Number.isNaN(parsed.getTime())) return "";
  return `Synced ${parsed.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  })}`;
};
