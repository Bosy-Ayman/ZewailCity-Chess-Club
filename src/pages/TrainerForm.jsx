import React, { Fragment } from "react";
import ApplicationForm from "./ApplicationForm";

const TrainerForm = () => {
  const roleTitle = "Trainer Member";
  const roleDesc = "Provide training sessions for club members to enhance their chess skills, and create educational content such as selecting puzzles and posts for social media.";
  
  const roleSpecificContent = (
    <Fragment>
      <section className="form-section trainer-section">
        <h2>Section 2: Trainer Committee Questions</h2>
        <p className="section-note">
          Focus: Sharing chess knowledge and improving the skills of club members.
        </p>

        <label htmlFor="chess-score">Your highest chess rating*</label>
        <input type="number" id="chess-score" name="chess-score" min="0" required />

        <label htmlFor="chess-rating-platform">Platform, time control, and rating type*</label>
        <input type="text" id="chess-rating-platform" name="chess-rating-platform" placeholder="Example: Chess.com — Rapid — 1500" required />

        <label>Have you ever applied to this role before?*</label>
        <div className="radio-group">
          <input type="radio" id="trainer-previous-app-yes" name="trainer-previous-app" value="yes" required />
          <label htmlFor="trainer-previous-app-yes">Yes</label>
          
          <input type="radio" id="trainer-previous-app-no" name="trainer-previous-app" value="no" />
          <label htmlFor="trainer-previous-app-no">No</label>
        </div>
        
        <label htmlFor="trainer-availability">Optional: How many training sessions could you lead per week, and which campus times generally suit you?</label>
        <textarea
          id="trainer-availability"
          name="trainer-availability"
          rows="3"
          placeholder="Example: 2 sessions per week; afternoons after 4:00 PM"
        ></textarea>
        <p className="section-note" style={{ marginTop: "0.75rem" }}>
          Detailed Sunday–Thursday availability can be managed later in your Profile.
        </p>
      </section>
    </Fragment>
  );

  return (
    <ApplicationForm
      title={roleTitle}
      department="Training & Masterclasses"
      roleDescription={roleDesc}
      roleSpecificContent={roleSpecificContent}
    />
  );
};

export default TrainerForm;