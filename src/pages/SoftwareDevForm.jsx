import React, { Fragment } from "react";
import ApplicationForm from "./ApplicationForm";

const SoftwareDevForm = () => {
  const roleTitle = "Software Developer";
  const roleDesc = "The Software Development team builds and maintains the ZC Chess Club official website, tournament pairing engines, live leaderboards, and interactive chess tools for the campus community.";

  const roleSpecificContent = (
    <Fragment>
      <section className="form-section dev-section">
        <h2>Section 2: Software Development Questions</h2>
        <p className="section-note">
          Focus: {roleDesc}
        </p>

        <label htmlFor="dev-tech-stack">What programming languages, frameworks, or web technologies are you proficient in (e.g., React, Node.js, JavaScript, Python, CSS, MongoDB)?*</label>
        <textarea id="dev-tech-stack" name="dev-tech-stack" rows="3" placeholder="e.g., React, JavaScript, CSS, Node.js, Git..." required></textarea>

        <label htmlFor="dev-portfolio">GitHub Profile, Portfolio URL, or links to previous projects / code samples (write N/A if not applicable)*</label>
        <textarea id="dev-portfolio" name="dev-portfolio" rows="2" placeholder="e.g., https://github.com/yourusername or project demo link" required></textarea>

        <label>Do you have previous experience building full-stack web applications, UI design, or chess-related software tools?*</label>
        <div className="radio-group">
          <input type="radio" id="dev-exp-yes" name="dev-experience" value="yes" required />
          <label htmlFor="dev-exp-yes">Yes</label>

          <input type="radio" id="dev-exp-no" name="dev-experience" value="no" />
          <label htmlFor="dev-exp-no">No</label>
        </div>

        <label htmlFor="dev-contributions">What features or improvements would you love to build or contribute to the ZC Chess Club platform?*</label>
        <textarea id="dev-contributions" name="dev-contributions" rows="4" placeholder="Share your ideas (e.g., tournament bracket generators, interactive board analysis, puzzle trainers, mobile responsiveness, etc.)" required></textarea>
      </section>
    </Fragment>
  );

  return (
    <ApplicationForm
      title={roleTitle}
      department="Software Development"
      roleDescription={roleDesc}
      roleSpecificContent={roleSpecificContent}
    />
  );
};

export default SoftwareDevForm;
