import { useState } from "react";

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

const ChessHubAvatar = ({ src, name, size = 24, className = "" }) => {
  const [failed, setFailed] = useState(false);
  const url = String(src || "").trim();
  const showPicture = Boolean(url) && !failed;
  return (
    <span
      className={`chub-avatar ${className}`.trim()}
      style={{ width: size, height: size, fontSize: Math.max(10, Math.round(size * 0.38)) }}
    >
      {showPicture ? (
        <img src={url} alt="" width={size} height={size} loading="lazy" onError={() => setFailed(true)} />
      ) : (
        <span className="chub-avatar-initials" aria-hidden="true">{initialsOf(name)}</span>
      )}
    </span>
  );
};

export default ChessHubAvatar;
