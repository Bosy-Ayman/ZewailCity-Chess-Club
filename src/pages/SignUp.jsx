import React, { useState, useEffect } from "react";
import Header from "../components/Header";
import "./SignUp.css"; 
import { Link, useNavigate } from "react-router-dom";
import { Trophy, GraduationCap, FolderKanban, UserPlus } from "lucide-react";

const API_BASE = process.env.REACT_APP_API_URL || (process.env.NODE_ENV === "production" ? "" : "http://localhost:5000");
const GOOGLE_CLIENT_ID = process.env.REACT_APP_GOOGLE_CLIENT_ID || "963065836254-h2pdhhkdgt5c9p4vim5ervkdc13iqhl9.apps.googleusercontent.com";

export default function SignUp() {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const toggleSidebar = () => setSidebarOpen(!sidebarOpen);

  const navigate = useNavigate();
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [id, setId] = useState("");
  const [phone, setPhone] = useState("");
  const [major, setMajor] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [googleCredential, setGoogleCredential] = useState("");
  
  const [errorMessage, setErrorMessage] = useState("");
  const [successMessage, setSuccessMessage] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [emailTaken, setEmailTaken] = useState(null); // { message, signInProvider }
  // Email verification: after creating an account, a 6-digit code must be entered.
  const [otpStage, setOtpStage] = useState(null); // { email }
  const [otpCode, setOtpCode] = useState("");

  // Tell the visitor the email is already used while they are still on the email field,
  // instead of after they fill in the whole form and submit.
  useEffect(() => {
    const candidate = email.trim();
    // Only ask once it looks like an address, so we do not fire on every keystroke.
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(candidate)) {
      setEmailTaken(null);
      return;
    }

    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`${API_BASE}/api/admin/signup/check-email`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: candidate })
        });
        const data = await res.json();
        if (cancelled) return;
        setEmailTaken(data.exists
          ? { message: data.message || "An account with this email already exists.", signInProvider: data.signInProvider || "password" }
          : null);
      } catch {
        if (!cancelled) setEmailTaken(null); // never block sign-up because the check failed
      }
    }, 450);

    return () => { cancelled = true; clearTimeout(timer); };
  }, [email]);

  const handleGoogleLoginSuccess = async (response) => {
    try {
      const credential = response.credential;
      const parts = credential.split('.');
      if (parts.length !== 3) {
        throw new Error("Invalid Google credential format");
      }
      const payload = JSON.parse(window.atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')));
      
      setEmail(payload.email || "");
      setFullName(payload.name || "");
      setGoogleCredential(credential);
      setErrorMessage("");
      setSuccessMessage("Google account connected! Please enter your Student ID, Phone Number, and Major below to finish signing up.");
    } catch (err) {
      setErrorMessage(err.message || "Google account connection failed.");
    }
  };

  useEffect(() => {
    const initializeGoogle = () => {
      if (window.google && window.google.accounts) {
        const btnEl = document.getElementById("google-signup-btn");
        if (!btnEl) return;
        const containerW = btnEl.parentElement?.clientWidth || 320;
        const targetW = Math.max(240, Math.min(containerW, 360));

        window.google.accounts.id.initialize({
          client_id: GOOGLE_CLIENT_ID,
          callback: handleGoogleLoginSuccess
        });
        window.google.accounts.id.renderButton(
          btnEl,
          { theme: "filled_blue", size: "large", width: targetW, shape: "rectangular", logo_alignment: "left" }
        );
      }
    };

    if (window.google) {
      initializeGoogle();
    } else {
      const interval = setInterval(() => {
        if (window.google) {
          initializeGoogle();
          clearInterval(interval);
        }
      }, 100);
      return () => clearInterval(interval);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSignUpSubmit = async (e) => {
    e.preventDefault();
    setErrorMessage("");
    setSuccessMessage("");

    const cleanName = fullName.trim();
    const cleanEmail = email.trim();
    const cleanId = id.trim();
    const cleanPhone = phone.trim();
    const cleanMajor = major.trim();

    if (!cleanName || !cleanEmail || !cleanId || !cleanPhone || !cleanMajor) {
      setErrorMessage("All fields are required.");
      return;
    }

    if (!/^\d+$/.test(cleanId)) {
      setErrorMessage("Student ID must contain numbers only.");
      return;
    }

    if (!/^\d+$/.test(cleanPhone)) {
      setErrorMessage("Phone Number must contain numbers only.");
      return;
    }

    if (!googleCredential && (!password || password.length < 8)) {
      setErrorMessage("Password must be at least 8 characters.");
      return;
    }

    if (!googleCredential && password !== confirmPassword) {
      setErrorMessage("Passwords do not match.");
      return;
    }

    setIsLoading(true);

    const derivedBatch = id && id.trim().length >= 4 && /^\d{4}/.test(id.trim())
      ? id.trim().slice(0, 4)
      : "2026";

    try {
      let res;
      if (googleCredential) {
        res = await fetch(`${API_BASE}/api/admin/google-login`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ 
            credential: googleCredential, 
            name: fullName, 
            idNumber: id, 
            phone, 
            major,
            batch: derivedBatch
          })
        });
      } else {
        res = await fetch(`${API_BASE}/api/admin/signup`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ 
            email, 
            password, 
            name: fullName, 
            idNumber: id, 
            phone, 
            major,
            batch: derivedBatch
          })
        });
      }

      const data = await res.json();
      if (!res.ok) {
        if (data.code === 'EMAIL_IN_USE' || data.code === 'EMAIL_EXISTS_UNLINKED') {
          setEmailTaken({
            message: data.error,
            signInProvider: data.signInProvider || "password"
          });
        }
        throw new Error(data.error || "Failed to create account.");
      }

      // A password account is created unverified: the session only comes after the
      // emailed 6-digit code is confirmed.
      if (data.otpRequired && data.token === undefined) {
        setOtpStage({ email: data.email });
        setOtpCode("");
        setSuccessMessage(data.message || "A 6-digit verification code was sent to your email.");
        return;
      }

      localStorage.setItem("adminToken", data.token);
      localStorage.setItem("adminEmail", data.user.email);
      localStorage.setItem("userRole", data.user.role);

      setSuccessMessage("Account created successfully!");
      setTimeout(() => {
        navigate("/admin");
      }, 1500);
    } catch (err) {
      setErrorMessage(err.message || "Sign up failed.");
    } finally {
      setIsLoading(false);
    }
  };

  const handleVerifyOtp = async () => {
    if (!/^[0-9]{6}$/.test(otpCode.trim())) {
      setErrorMessage("Enter the 6-digit code from your email.");
      return;
    }
    setIsLoading(true);
    setErrorMessage("");
    try {
      const res = await fetch(`${API_BASE}/api/admin/signup/verify-otp`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: otpStage.email, code: otpCode.trim() })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Verification failed.");

      localStorage.setItem("adminToken", data.token);
      localStorage.setItem("adminEmail", data.user.email);
      localStorage.setItem("userRole", data.user.role);
      if (data.user.clubRoles) localStorage.setItem("userClubRoles", JSON.stringify(data.user.clubRoles));

      setSuccessMessage("Email verified successfully!");
      setTimeout(() => navigate("/admin"), 1200);
    } catch (err) {
      setErrorMessage(err.message || "Verification failed.");
    } finally {
      setIsLoading(false);
    }
  };

  const handleResendOtp = async () => {
    setIsLoading(true);
    setErrorMessage("");
    try {
      const res = await fetch(`${API_BASE}/api/admin/signup/resend-otp`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: otpStage.email })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not resend the code.");
      setSuccessMessage(data.message);
    } catch (err) {
      setErrorMessage(err.message || "Could not resend the code.");
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="signup-page">
      <Header sidebarOpen={sidebarOpen} toggleSidebar={toggleSidebar} />

      <div className="signup-split-container">
        {/* Left Panel: Signup Form */}
        <div className="signup-form-panel">
          <div className="signup-card-split">
            <div className="flex items-center justify-center gap-2 mb-2">
              <UserPlus className="text-accent" size={24} />
              <h2 className="signup-title-split m-0">Create Your Account</h2>
            </div>
            <p className="signup-subtitle-split">Join the Zewail City Chess Club today.</p>

            {errorMessage && <div className="signup-alert-split error">{errorMessage}</div>}
            {successMessage && <div className="signup-alert-split success">{successMessage}</div>}

            {otpStage && (
              <div className="signup-form-split" style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
                <p className="signup-subtitle-split" style={{ margin: 0 }}>
                  We sent a 6-digit code to <strong>{otpStage.email}</strong>. Enter it below to activate your account.
                </p>
                <div className="signup-input-wrapper">
                  <label className="signup-input-label" htmlFor="su-otp">Verification code</label>
                  <input
                    id="su-otp"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    placeholder="123456"
                    maxLength={6}
                    className="signup-input-split"
                    value={otpCode}
                    onChange={(e) => setOtpCode(e.target.value.replace(/[^0-9]/g, ""))}
                    onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); handleVerifyOtp(); } }}
                    style={{ letterSpacing: "0.4em", textAlign: "center", fontSize: "1.3rem" }}
                    autoFocus
                  />
                </div>
                <button type="button" className="premium-btn-primary signup-button-split" onClick={handleVerifyOtp} disabled={isLoading}>
                  {isLoading ? "Verifying..." : "Verify email"}
                </button>
                <button type="button" className="signup-input-label" onClick={handleResendOtp} disabled={isLoading}
                  style={{ background: "none", border: "none", cursor: "pointer", textAlign: "center", textDecoration: "underline" }}>
                  Didn't get the code? Resend it
                </button>
              </div>
            )}

            {!otpStage && (
            <>
            <form className="signup-form-split" onSubmit={handleSignUpSubmit}>
              <div className="signup-form-row">
                <div className="signup-input-wrapper">
                  <label className="signup-input-label" htmlFor="su-fullname">Full Name</label>
                  <input
                    id="su-fullname"
                    type="text"
                    placeholder="e.g. Ahmed Kamal"
                    className="signup-input-split"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    required
                    readOnly={!!googleCredential}
                    autoComplete="name"
                  />
                </div>
                <div className="signup-input-wrapper">
                  <label className="signup-input-label" htmlFor="su-email">Email Address</label>
                  <input
                    id="su-email"
                    type="email"
                    placeholder="your@email.com"
                    className="signup-input-split"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                    readOnly={!!googleCredential}
                    autoComplete="email"
                    aria-invalid={emailTaken ? "true" : "false"}
                    aria-describedby={emailTaken ? "su-email-taken" : undefined}
                  />
                  {emailTaken && (
                    <p className="signup-email-taken" id="su-email-taken" role="alert">
                      <span>⚠️ {emailTaken.message}</span>
                      <Link to="/admin" className="signup-email-taken-link">Sign in instead →</Link>
                    </p>
                  )}
                </div>
              </div>

              <div className="signup-form-row">
                <div className="signup-input-wrapper">
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <label className="signup-input-label" htmlFor="su-id">Student ID</label>
                    {id && id.trim().length >= 4 && /^\d{4}/.test(id.trim()) && (
                      <span style={{ fontSize: "0.72rem", color: "#f3c144", fontWeight: "700" }}>
                        🎓 Batch {id.trim().slice(0, 4)}
                      </span>
                    )}
                  </div>
                  <input
                    id="su-id"
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    placeholder="e.g. 202301234"
                    className="signup-input-split"
                    value={id}
                    onChange={(e) => setId(e.target.value.replace(/\D/g, ""))}
                    required
                    autoComplete="off"
                  />
                </div>
                <div className="signup-input-wrapper">
                  <label className="signup-input-label" htmlFor="su-phone">Phone Number</label>
                  <input
                    id="su-phone"
                    type="tel"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    placeholder="e.g. 01012345678"
                    className="signup-input-split"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value.replace(/\D/g, ""))}
                    required
                    autoComplete="tel"
                  />
                </div>
              </div>

              <div className="signup-form-row">
                <div className="signup-input-wrapper">
                  <label className="signup-input-label" htmlFor="su-major">Academic Major / Program</label>
                  <select
                    id="su-major"
                    className="signup-input-split signup-select-split"
                    value={major}
                    onChange={(e) => setMajor(e.target.value)}
                    required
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
                </div>
              </div>

              {!googleCredential && (
                <div className="signup-form-row">
                  <div className="signup-input-wrapper">
                    <label className="signup-input-label" htmlFor="su-password">Password</label>
                    <input
                      id="su-password"
                      type="password"
                      placeholder="Min. 8 characters"
                      className="signup-input-split"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      required
                      autoComplete="new-password"
                    />
                  </div>
                  <div className="signup-input-wrapper">
                    <label className="signup-input-label" htmlFor="su-confirm-password">Confirm Password</label>
                    <input
                      id="su-confirm-password"
                      type="password"
                      placeholder="Re-enter password"
                      className="signup-input-split"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      required
                      autoComplete="new-password"
                    />
                  </div>
                </div>
              )}

              <button type="submit" className="premium-btn-primary signup-button-split" disabled={isLoading}>
                {isLoading ? "Creating account..." : googleCredential ? "Complete Google Sign-Up" : "Sign Up"}
              </button>
            </form>

            <div className="signup-divider-split">
              <span>OR</span>
            </div>

            <div className="google-signup-container-split">
              <div id="google-signup-btn"></div>
            </div>

            <p className="signup-login-prompt">
              Already have an account? <Link to="/">Log in</Link>
            </p>
            </>
            )}
          </div>
        </div>

        {/* Right Panel: Additional Club Info */}
        <div className="signup-info-panel">
          <div className="signup-info-content">
            <span className="info-badge">Membership Benefits</span>
            <h2>ZC Chess Club Perks</h2>
            <p className="info-intro">
              Access Zewail City's premier intellectual space. Develop your logical thinking, network with players, and sharpen your tactics.
            </p>

            <div className="perks-list">
              <div className="perk-item">
                <div className="perk-icon">
                  <Trophy size={20} className="text-accent" />
                </div>
                <div className="perk-text">
                  <h3>Dynamic Tournaments</h3>
                  <p>Compete in Blitz, Rapid, and Classic Swiss & Knockout events directly tracked on our calendar.</p>
                </div>
              </div>

              <div className="perk-item">
                <div className="perk-icon">
                  <GraduationCap size={20} className="text-accent" />
                </div>
                <div className="perk-text">
                  <h3>Structured Training</h3>
                  <p>Access puzzles, strategic training, and master opening databases prepared by seasoned players.</p>
                </div>
              </div>

              <div className="perk-item">
                <div className="perk-icon">
                  <FolderKanban size={20} className="text-accent" />
                </div>
                <div className="perk-text">
                  <h3>Club Applications</h3>
                  <p>Apply to join club departments (OC, HR, PR, Multimedia, Training) and review progress in the Admin Panel.</p>
                </div>
              </div>
            </div>

            <div className="info-quote">
              <p>"Chess is the struggle against the error."</p>
              <span>— Johannes Zukertort</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
