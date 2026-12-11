import { useEffect, useState } from "react";

// A player's Chess.com picture, or their initials.
//
// The picture is optional: plenty of Chess.com accounts have no avatar, and a URL
// that stops resolving must not leave a broken image on the page. Initials are the
// default and the picture is the upgrade, so nothing here can render empty.
export const initialsOf = (name) => {
  const parts = String(name || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
};

const ChessHubAvatar = ({ src, fallbackSrc, name, size = 24, className = "" }) => {
  // One picture is the first choice and one is the second: a member's own profile
  // picture, then the Chess.com face of the account they linked. A picture that fails
  // to load moves the attempt to the next source, and when there is none left the
  // initials stand, so a dead URL never leaves a broken image on the page.
  const sources = [src, fallbackSrc]
    .map((value) => String(value || "").trim())
    .filter((value, index, all) => value && all.indexOf(value) === index);
  const [attempt, setAttempt] = useState(0);
  const sourceKey = sources.join("|");

  // A different player's pictures start again from the first one.
  useEffect(() => { setAttempt(0); }, [sourceKey]);

  const url = sources[attempt] || "";
  return (
    <span
      className={`chub-avatar ${className}`.trim()}
      style={{ width: size, height: size, fontSize: Math.max(10, Math.round(size * 0.38)) }}
    >
      {url ? (
        <img src={url} alt="" width={size} height={size} loading="lazy" onError={() => setAttempt((current) => current + 1)} />
      ) : (
        <span className="chub-avatar-initials" aria-hidden="true">{initialsOf(name)}</span>
      )}
    </span>
  );
};

export default ChessHubAvatar;
