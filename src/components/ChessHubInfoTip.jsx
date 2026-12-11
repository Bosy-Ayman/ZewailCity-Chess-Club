import { useId, useState } from "react";

// The "why" behind a name, without a paragraph of explanation sitting on the page.
// It opens on hover, on keyboard focus and on a tap, and it is a real button with
// aria-expanded and a tooltip role, so a phone and a keyboard can both reach it.
const ChessHubInfoTip = ({ text, label = "More information" }) => {
  const id = useId();
  const [open, setOpen] = useState(false);
  return (
    <span className={`chub-tip${open ? " open" : ""}`}>
      <button
        type="button"
        className="chub-tip-btn"
        aria-label={label}
        aria-expanded={open}
        aria-describedby={open ? id : undefined}
        onClick={() => setOpen((value) => !value)}
        onBlur={() => setOpen(false)}
      >
        i
      </button>
      <span className="chub-tip-bubble" id={id} role="tooltip">{text}</span>
    </span>
  );
};

export default ChessHubInfoTip;
