import React, { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import Header from "../components/Header";
import Footer from "../components/Footer";
import { withAuthHeader } from "../utils/authHeaders";
import './ApplicationForm.css'; // Import the new CSS

// A reusable component for the application forms
const ApplicationForm = ({ title, department, roleDescription, roleSpecificContent }) => {
  const navigate = useNavigate();

  // State for submission status
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState(null);
  const [success, setSuccess] = useState(false);

  // Profile data state
  const [profile, setProfile] = useState({
    name: "",
    email: "",
    idNumber: "",
    phone: "",
    major: "",
    batch: "2026"
  });

  const [showBasicInfo, setShowBasicInfo] = useState(false);

  // Fetch profile on mount
  useEffect(() => {
    const email = localStorage.getItem("adminEmail");
    if (!email) {
      navigate("/?login=true");
      return;
    }

    const API_BASE = process.env.REACT_APP_API_URL || (process.env.NODE_ENV === "production" ? "" : "http://localhost:5000");
    fetch(`${API_BASE}/api/profile?me=1`, { headers: withAuthHeader() })
      .then(res => res.json())
      .then(data => {
        setProfile(data);
      })
      .catch(err => {
        console.error("Error loading user profile:", err);
        setProfile(prev => ({ ...prev, email }));
      });
  }, [navigate]);

  const handleProfileChange = (e) => {
    const { name, value } = e.target;
    setProfile({ ...profile, [name]: value });
  };

const handleSubmit = async (e) => {
  e.preventDefault();
  setIsLoading(true);
  setError(null);
  setSuccess(false);

  const traineeConceptGroup = e.target.querySelector(".trainee-checkbox-grid");
  if (traineeConceptGroup && !traineeConceptGroup.querySelector("input[type='checkbox']:checked")) {
    setError("Please select at least one chess concept, or select 'None of these yet'.");
    setIsLoading(false);
    return;
  }

  // Validate that profile details exist
  if (!profile.name || !profile.idNumber || !profile.phone || !profile.major) {
    setError("Please complete all basic information fields. Toggle 'Verify / Edit Profile Fields' to enter missing details.");
    setIsLoading(false);
    return;
  }

  // Reliable collection of ALL named form fields
  const formData = new FormData(e.target);
  const roleSpecificData = {};

  // These are the basic fields – we do NOT put them inside roleSpecificData
  const basicKeys = new Set([
    "name", "email", "idNumber", "phone", "major", "batch",
    "role-choice", "roleTitle", "department"
  ]);

  const collectedValues = new Map();
  for (const [key, value] of formData.entries()) {
    if (!basicKeys.has(key) && value !== undefined && String(value).trim() !== "") {
      if (!collectedValues.has(key)) collectedValues.set(key, []);
      collectedValues.get(key).push(String(value).trim());
    }
  }
  collectedValues.forEach((values, key) => {
    roleSpecificData[key] = values.length > 1 ? values.join(", ") : values[0];
  });

  const payload = {
    name: profile.name,
    email: profile.email,
    idNumber: profile.idNumber,
    phone: profile.phone,
    major: profile.major,
    batch: profile.batch || "2026",
    roleTitle: title || "Member",
    department: department || title || "General Committee",
    roleSpecificData,               // ← Admin looks for this
  };

  try {
    const API_BASE = process.env.REACT_APP_API_URL || (process.env.NODE_ENV === "production" ? "" : "http://localhost:5000");
    const response = await fetch(`${API_BASE}/api/applications`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });

    const result = await response.json();

    if (response.ok) {
      setSuccess(true);
      e.target.reset();
    } else {
      setError(result.error || "Submission failed. Please try again.");
    }
  } catch (err) {
    setError("A network error occurred. Please check your connection.");
  } finally {
    setIsLoading(false);
  }
};

  return (
    <div className="form-page-wrapper">
      <Header />
      
      <main className="form-container">
        <h1 className="site-page-title">♟️ ZC Chess Club Recruitment Form</h1>
        <p className="form-description">
          "Chess is the gymnasium of the mind." – Blaise Pascal. We are currently accepting applications for the 
          {title} team.
        </p>

        <form onSubmit={handleSubmit}>
          {/* --- Section 1: Basic Information (Pre-filled summary card) --- */}
          <section className="form-section basic-info-section">
            <h2>Section 1: Basic Information</h2>
            <p className="section-note">
              {roleDescription}
            </p>
            
            <div className="profile-summary-box" style={{ 
              padding: "20px", 
              background: "#181611", 
              border: "1px solid #675832", 
              borderRadius: "8px", 
              marginBottom: "20px",
              lineHeight: "1.6"
            }}>
              <h3 style={{ color: "white", marginTop: 0, marginBottom: "12px", fontSize: "1.1rem" }}>Applying As:</h3>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: "10px" }}>
                <div><strong>Name:</strong> {profile.name || <span style={{ color: "#e74c3c", fontStyle: "italic" }}>Not Set</span>}</div>
                <div><strong>Email:</strong> {profile.email}</div>
                <div><strong>ID:</strong> {profile.idNumber || <span style={{ color: "#e74c3c", fontStyle: "italic" }}>Not Set</span>}</div>
                <div><strong>Phone:</strong> {profile.phone || <span style={{ color: "#e74c3c", fontStyle: "italic" }}>Not Set</span>}</div>
                <div><strong>Major:</strong> {profile.major || <span style={{ color: "#e74c3c", fontStyle: "italic" }}>Not Set</span>}</div>
                <div><strong>Batch:</strong> {profile.batch || "2026"}</div>
              </div>
              <div style={{ marginTop: "15px", borderTop: "1px dashed #342c19", paddingTop: "10px", textAlign: "right" }}>
                <button 
                  type="button" 
                  onClick={() => setShowBasicInfo(!showBasicInfo)}
                  style={{ 
                    background: "none", 
                    border: "none", 
                    color: "#f4c653", 
                    cursor: "pointer", 
                    fontSize: "0.85rem", 
                    textDecoration: "underline",
                    fontWeight: "bold" 
                  }}
                >
                  {showBasicInfo ? "Hide Profile Inputs" : "Verify / Edit Profile Fields"}
                </button>
              </div>
            </div>

            {showBasicInfo && (
              <div className="profile-inputs-slide" style={{ animation: "fadeIn 0.3s ease" }}>
                <label htmlFor="name">Name*</label>
                <input type="text" id="name" name="name" value={profile.name} onChange={handleProfileChange} required />
                
                <label htmlFor="id">ID*</label>
                <input type="text" id="id" name="idNumber" value={profile.idNumber} onChange={handleProfileChange} required />
                
                <label htmlFor="phone">Phone Number*</label>
                <input type="tel" id="phone" name="phone" value={profile.phone} onChange={handleProfileChange} required />
                
                <label htmlFor="major">Academic Major / Program*</label>
                <select 
                  id="major" 
                  name="major" 
                  value={profile.major || ""} 
                  onChange={handleProfileChange} 
                  required 
                  style={{ width: "100%", padding: "10px 12px", background: "#1c1914", border: "1px solid rgba(243, 193, 68, 0.3)", borderRadius: "8px", color: "#fff", fontSize: "14px", marginBottom: "16px" }}
                >
                  <option value="" disabled>-- Select Your ZC Major / Program --</option>
                  
                  <optgroup label="🏛️ School of Engineering">
                    <option value="Aerospace Engineering">Aerospace Engineering</option>
                    <option value="Chemical and Environmental Engineering">Chemical and Environmental Engineering</option>
                    <option value="Communications and Computer Engineering">Communications and Computer Engineering</option>
                    <option value="Mechatronics Engineering">Mechatronics Engineering</option>
                    <option value="Nanotechnology and Nanoelectronics Engineering">Nanotechnology and Nanoelectronics Engineering</option>
                    <option value="Renewable Energy Engineering">Renewable Energy Engineering</option>
                  </optgroup>

                  <optgroup label="🔬 School of Science">
                    <option value="Biomedical Sciences">Biomedical Sciences</option>
                    <option value="Biotechnology">Biotechnology</option>
                    <option value="Nano Science">Nano Science</option>
                    <option value="Physics (Physics of the Universe)">Physics (Physics of the Universe)</option>
                  </optgroup>

                  <optgroup label="💻 School of Business & Computing (CSAI)">
                    <option value="Data Science and Artificial Intelligence (DSAI)">Data Science and Artificial Intelligence (DSAI)</option>
                    <option value="Software Development (SW)">Software Development (SW)</option>
                    <option value="Information Technology (IT)">Information Technology (IT)</option>
                    <option value="Computer Science and Artificial Intelligence (CSAI - General)">Computer Science and Artificial Intelligence (CSAI - General)</option>
                    <option value="Business Informatics">Business Informatics</option>
                  </optgroup>

                  <optgroup label="🎓 Faculty & Academic Staff">
                    <option value="Teaching Assistant (TA)">Teaching Assistant (TA)</option>
                    <option value="Research Assistant (RA)">Research Assistant (RA)</option>
                    <option value="Professor / Faculty">Professor / Faculty</option>
                  </optgroup>

                  <optgroup label="✨ General & Other">
                    <option value="General / Foundation Year">General / Foundation Year</option>
                    <option value="Other">Other</option>
                  </optgroup>
                </select>
                
                <label htmlFor="batch">Batch*</label>
                <input type="text" id="batch" name="batch" value={profile.batch} onChange={handleProfileChange} required />
              </div>
            )}
            
            <label htmlFor="role-choice">Applying for Role*</label>
            <input type="text" id="role-choice" name="role-choice" value={title} readOnly style={{ opacity: 0.8, cursor: "not-allowed" }} />
          </section>
          
          {/* --- Role Specific Content (Dynamic) --- */}
          {roleSpecificContent}
          
          {/* --- Submission & Status Messages --- */}
          <div className="form-status" aria-live="polite">
            {success && (
              <p className="status-success">
                Application for {title} submitted successfully! We will review your details soon.
              </p>
            )}
            {error && (
              <p className="status-error">
                <strong>Error:</strong> {error}
              </p>
            )}
          </div>
          
          <button type="submit" className="submit-btn" disabled={isLoading}>
            {isLoading ? 'Submitting...' : 'Submit Application'}
          </button>
        </form>
      </main>
      
      <Footer />
    </div>
  );
};

export default ApplicationForm;
