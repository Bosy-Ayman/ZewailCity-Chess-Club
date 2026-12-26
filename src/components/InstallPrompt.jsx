import React, { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { hasInstallPrompt, isStandalone, onInstallPromptChange, promptInstall } from '../utils/pwa';

const VISITS_KEY = 'zc.pwa.visits';
const DISMISSED_KEY = 'zc.pwa.installDismissed';
const SESSION_KEY = 'zc.pwa.counted';

// Chrome only offers the install prompt when it decides the site qualifies. This is the club's
// own invitation, shown once a member has come back a second time, never on the admin pages, and
// dismissible for good.
const InstallPrompt = () => {
  const location = useLocation();
  const [available, setAvailable] = useState(hasInstallPrompt());
  const [visible, setVisible] = useState(false);
  // It is fixed to the bottom of the screen, so on a phone it sat over the hero heading. It now
  // waits until the first screen has been scrolled past.
  const [scrolledPastHero, setScrolledPastHero] = useState(false);

  useEffect(() => onInstallPromptChange(setAvailable), []);

  useEffect(() => {
    const check = () => setScrolledPastHero(window.scrollY > Math.min(360, window.innerHeight * 0.6));
    check();
    window.addEventListener("scroll", check, { passive: true });
    window.addEventListener("resize", check);
    return () => {
      window.removeEventListener("scroll", check);
      window.removeEventListener("resize", check);
    };
  }, []);

  useEffect(() => {
    try {
      if (!sessionStorage.getItem(SESSION_KEY)) {
        const visits = Number(localStorage.getItem(VISITS_KEY) || '0') + 1;
        localStorage.setItem(VISITS_KEY, String(visits));
        sessionStorage.setItem(SESSION_KEY, '1');
      }
    } catch (error) {
      return;
    }
    let visits = 0;
    let dismissed = false;
    try {
      visits = Number(localStorage.getItem(VISITS_KEY) || '0');
      dismissed = localStorage.getItem(DISMISSED_KEY) === '1';
    } catch (error) {
      return;
    }
    const onAdmin = location.pathname.startsWith('/admin');
    setVisible(!dismissed && visits >= 2 && !onAdmin && !isStandalone() && available && scrolledPastHero);
  }, [location.pathname, available, scrolledPastHero]);

  if (!visible) return null;

  const dismiss = () => {
    try { localStorage.setItem(DISMISSED_KEY, '1'); } catch (error) { /* private mode */ }
    setVisible(false);
  };

  return (
    <div
      role="dialog"
      aria-label="Install the club app"
      style={{
        position: 'fixed',
        left: '12px',
        right: '12px',
        bottom: '78px',
        zIndex: 4000,
        display: 'flex',
        alignItems: 'center',
        gap: '12px',
        padding: '12px 14px',
        borderRadius: '14px',
        background: 'rgba(24, 22, 17, 0.97)',
        border: '1px solid rgba(243, 193, 68, 0.45)',
        boxShadow: '0 12px 30px rgba(0, 0, 0, 0.45)',
        color: '#f0f0f0'
      }}
    >
      <img loading="lazy" decoding="async" src="/Icons/pwa-192.png" alt="" width="40" height="40" style={{ borderRadius: '10px' }} />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontWeight: 700, fontSize: '0.9rem' }}>Put the club on your home screen</div>
        <div style={{ fontSize: '0.78rem', color: '#bab19c', marginTop: '2px' }}>Opens full screen, no browser bar.</div>
      </div>
      <button
        type="button"
        onClick={async () => { await promptInstall(); setVisible(false); }}
        style={{ background: 'linear-gradient(135deg, #f3c144, #e5a922)', color: '#111', border: 0, borderRadius: '9px', padding: '9px 14px', fontWeight: 700, fontSize: '0.82rem', cursor: 'pointer' }}
      >
        Install
      </button>
      <button
        type="button"
        onClick={dismiss}
        aria-label="Not now"
        style={{ background: 'transparent', color: '#bab19c', border: 0, fontSize: '1.05rem', cursor: 'pointer', padding: '4px 2px' }}
      >
        ✕
      </button>
    </div>
  );
};

export default InstallPrompt;
