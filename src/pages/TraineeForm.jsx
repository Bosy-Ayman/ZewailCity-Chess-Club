import React, { Fragment, useState } from "react";
import ApplicationForm from "./ApplicationForm";

const TraineeForm = () => {
  const [concepts, setConcepts] = useState([]);
  const roleTitle = "Trainee Member";
  const roleDesc = "New members who are learning the basics of chess and developing their skills through structured training sessions. This role is focused purely on learning and participation.";
  
  const roleSpecificContent = (
    <Fragment>
      <section className="form-section trainee-section">
        <h2>Section 2: Initial Chess Assessment</h2>
        <p className="section-note">
          This is a friendly screening, not a test or final classification. Answer honestly so the trainers can plan suitable sessions.
        </p>

        <label htmlFor="trainee-chess-knowledge">Which statement best describes your current chess knowledge?*</label>
        <select id="trainee-chess-knowledge" name="trainee-chess-knowledge" required>
          <option value="">-- Select your chess knowledge --</option>
          <option value="never">I have never learned how to play chess.</option>
          <option value="some-moves">I know how some pieces move, but I am not confident with the rules.</option>
          <option value="complete-game">I know the rules and can play a complete chess game.</option>
          <option value="regular">I regularly play chess and understand basic tactics and strategies.</option>
        </select>

        <label>Which chess concepts are you familiar with? Select all that apply.*</label>
        <div className="trainee-checkbox-grid">
          {[
            ["Castling", "Castling"],
            ["Opening principles", "Opening principles"],
            ["Forks", "Forks"],
            ["Pins", "Pins"],
            ["Skewers", "Skewers"],
            ["Calculation", "Calculation"],
            ["Endgames", "Endgames"],
            ["Positional play", "Positional play"],
            ["None yet", "None of these yet"]
          ].map(([value, label]) => (
            <label key={value} className="trainee-checkbox-option">
              <input
                type="checkbox"
                name="trainee-concepts"
                value={value}
                checked={concepts.includes(value)}
                onChange={(e) => {
                  const checked = e.target.checked;
                  setConcepts(prev => {
                    if (checked && value === "None yet") return ["None yet"];
                    if (checked) return [...prev.filter(item => item !== "None yet"), value];
                    return prev.filter(item => item !== value);
                  });
                }}
              />
              <span>{label}</span>
            </label>
          ))}
        </div>

        <label htmlFor="trainee-playing-duration">How long have you been playing chess?*</label>
        <select id="trainee-playing-duration" name="trainee-playing-duration" required>
          <option value="">-- Select duration --</option>
          <option value="less-3-months">Less than 3 months</option>
          <option value="3-12-months">3–12 months</option>
          <option value="1-3-years">1–3 years</option>
          <option value="more-3-years">More than 3 years</option>
          <option value="no-background">No background</option>
        </select>

        <label htmlFor="trainee-frequency">How frequently do you play chess?*</label>
        <select id="trainee-frequency" name="trainee-frequency" required>
          <option value="">-- Select frequency --</option>
          <option value="rarely">Rarely</option>
          <option value="few-times-month">A few times per month</option>
          <option value="1-2-times-week">1–2 times per week</option>
          <option value="3-plus-times-week">3 or more times per week</option>
        </select>

        <label htmlFor="trainee-tournament-experience">Have you participated in chess tournaments?*</label>
        <select id="trainee-tournament-experience" name="trainee-tournament-experience" required>
          <option value="">-- Select experience --</option>
          <option value="never">No, never</option>
          <option value="friendly-school">Yes, friendly or school tournaments</option>
          <option value="university-local">Yes, university or local tournaments</option>
          <option value="rated">Yes, official rated tournaments</option>
        </select>

        <label htmlFor="trainee-online-rating">What is your current online chess rating, if available?</label>
        <input
          type="text"
          id="trainee-online-rating"
          name="trainee-online-rating"
          placeholder="Example: Chess.com — Rapid — 1200"
        />

        <label htmlFor="trainee-self-level">How would you describe your current chess level?*</label>
        <select id="trainee-self-level" name="trainee-self-level" required>
          <option value="">-- Select level --</option>
          <option value="beginner">Beginner</option>
          <option value="intermediate">Intermediate</option>
          <option value="advanced">Advanced</option>
          <option value="not-sure">I'm not sure</option>
        </select>

        <label htmlFor="trainee-goals">What is your main goal in joining the Chess Club?*</label>
        <select id="trainee-goals" name="trainee-goals" required>
          <option value="">-- Select a goal --</option>
          <option value="learn-from-scratch">Learn chess from scratch</option>
          <option value="general-improvement">Improve my general playing skills</option>
          <option value="tactics-strategy">Develop my tactical and strategic understanding</option>
          <option value="competitive">Prepare for competitive tournaments</option>
          <option value="social">Play chess socially and enjoy club activities</option>
        </select>

        <label htmlFor="trainee-university-representation">Would you be interested in representing the Chess Club in university tournaments?*</label>
        <select id="trainee-university-representation" name="trainee-university-representation" required>
          <option value="">-- Select an answer --</option>
          <option value="yes">Yes, I am interested</option>
          <option value="after-training">Maybe, after some training</option>
          <option value="not-sure">Not sure yet</option>
          <option value="no-social-play">No, I prefer training or social play</option>
        </select>

        <label htmlFor="trainee-sessions">How many training sessions can you usually attend per week?*</label>
        <select id="trainee-sessions" name="trainee-sessions" required>
          <option value="">-- Select availability --</option>
          <option value="0">0 — I cannot attend regularly at the moment</option>
          <option value="1">1 session</option>
          <option value="2">2 sessions</option>
          <option value="3-plus">3 or more sessions</option>
          <option value="depends">Not sure yet — it depends on the schedule</option>
        </select>
      </section>
    </Fragment>
  );

  return (
    <ApplicationForm
      title={roleTitle}
      department="Trainee Development"
      roleDescription={roleDesc}
      roleSpecificContent={roleSpecificContent}
    />
  );
};

export default TraineeForm;