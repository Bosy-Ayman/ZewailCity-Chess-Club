import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useLocation } from 'react-router-dom';
import CLUB_ROLES from '../data/clubRoles';
import STRINGS from './helperBotStrings';

const API_BASE = process.env.REACT_APP_API_URL || (process.env.NODE_ENV === 'production' ? '' : 'http://localhost:5000');
const DISMISS_KEY = 'zc.helper.hidden';

// A helper, not an assistant: four questions whose answers already exist on the site. Two come
// from the club's own data (roles, tomorrow's matches), two are fixed directions. Anything else
// points at the committee rather than inventing an answer.
const HelperBot = () => {
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const [hidden, setHidden] = useState(false);
  // Any number of answers can stay open at once, so the panel works as a page of help.
  const [expanded, setExpanded] = useState({});
  const [schedule, setSchedule] = useState({ state: 'idle', date: '', matches: [] });
  const panelRef = useRef(null);

  useEffect(() => {
    try { setHidden(localStorage.getItem(DISMISS_KEY) === '1'); } catch (error) { /* private mode */ }
  }, []);

  // Tomorrow's matches are fetched when the question is opened, never on page load, and a
  // failure is reported as a failure.
  const requested = useRef(false);
  useEffect(() => {
    if (!expanded.tomorrow || requested.current) return undefined;
    requested.current = true;
    let cancelled = false;
    setSchedule({ state: 'loading', date: '', matches: [] });
    fetch(`${API_BASE}/api/helper/matches-tomorrow`)
      .then((response) => {
        if (!response.ok) throw new Error('schedule');
        return response.json();
      })
      .then((data) => {
        if (cancelled) return;
        setSchedule({ state: 'ready', date: data.date || '', matches: Array.isArray(data.matches) ? data.matches : [] });
      })
      .catch(() => {
        if (!cancelled) setSchedule({ state: 'failed', date: '', matches: [] });
      });
    return () => { cancelled = true; };
  }, [expanded.tomorrow]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event) => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  // Never on the admin pages, and never on top of a page the member is working in.
  if (location.pathname.startsWith('/admin') || hidden) return null;

  const hide = () => {
    try { localStorage.setItem(DISMISS_KEY, '1'); } catch (error) { /* private mode */ }
    setHidden(true);
    setOpen(false);
  };

  const toggle = (id) => setExpanded((current) => ({ ...current, [id]: !current[id] }));

  const renderAnswer = (id) => {
    if (id === 'roles') {
      if (CLUB_ROLES.length === 0) return <p>{STRINGS.rolesEmpty}</p>;
      return (
        <ul style={{ margin: '6px 0 0', padding: 0, listStyle: 'none', display: 'flex', flexDirection: 'column', gap: '8px' }}>
          {CLUB_ROLES.map((role) => (
            <li key={role.id}>
              <div style={{ fontWeight: 700 }}>{role.title}</div>
              {role.desc ? <div style={{ color: '#bab19c' }}>{role.desc}</div> : null}
            </li>
          ))}
        </ul>
      );
    }
    if (id === 'tomorrow') {
      if (schedule.state === 'loading') return <p>{STRINGS.loading}</p>;
      if (schedule.state === 'failed') return <p>{STRINGS.tomorrowFailed}</p>;
      if (schedule.state !== 'ready') return null;
      if (schedule.matches.length === 0) return <p>{STRINGS.tomorrowEmpty}</p>;
      return (
        <div>
          <div style={{ color: '#bab19c', marginBottom: '6px' }}>
            {STRINGS.tomorrowHeading.replace('{date}', schedule.date)}
          </div>
          <ul style={{ margin: 0, padding: 0, listStyle: 'none', display: 'flex', flexDirection: 'column', gap: '8px' }}>
            {schedule.matches.map((match, index) => (
              <li key={`${match.tournament}-${match.round}-${index}`}>
                <div style={{ fontWeight: 700 }}>{match.time} · {match.tournament}{match.round ? ` · Round ${match.round}` : ''}</div>
                <div style={{ color: '#bab19c' }}>{match.white} vs {match.black}{match.location ? ` · ${match.location}` : ''}</div>
              </li>
            ))}
          </ul>
        </div>
      );
    }
    if (id === 'register') {
      return (
        <p>
          {STRINGS.registerAnswer}{' '}
          <Link to="/tournaments" onClick={() => setOpen(false)} style={{ color: '#f3c144' }}>{STRINGS.registerLink}</Link>
        </p>
      );
    }
    if (id === 'chesscom') {
      return (
        <p>
          {STRINGS.chesscomAnswer}{' '}
          <Link to="/profile" onClick={() => setOpen(false)} style={{ color: '#f3c144' }}>{STRINGS.chesscomLink}</Link>
        </p>
      );
    }
    return (
      <p>
        {STRINGS.fallback}{' '}
        <Link to="/contact" onClick={() => setOpen(false)} style={{ color: '#f3c144' }}>{STRINGS.fallbackLink}</Link>
      </p>
    );
  };

  const questionIds = ['roles', 'tomorrow', 'register', 'chesscom', 'other'];

  // Rendered into <body>: a transformed ancestor turns position:fixed into a position relative to
  // that ancestor, which is one way a fixed button ends up on the wrong side of the screen on one
  // page and not another. The style pins the physical left edge, never the inline one, so a
  // right-to-left document cannot move it either.
  return createPortal(
    <div
      className="helper-bot"
      style={{ position: 'fixed', left: '14px', right: 'auto', bottom: 'calc(84px + env(safe-area-inset-bottom, 0px))', zIndex: 3200 }}
    >
      {open && (
        <div
          ref={panelRef}
          role="dialog"
          aria-label={STRINGS.title}
          style={{
            position: 'absolute',
            left: 0,
            bottom: '58px',
            width: 'min(320px, calc(100vw - 28px))',
            maxHeight: '62vh',
            overflowY: 'auto',
            padding: '14px',
            borderRadius: '14px',
            background: 'rgba(24, 22, 17, 0.98)',
            border: '1px solid rgba(243, 193, 68, 0.4)',
            boxShadow: '0 18px 40px rgba(0, 0, 0, 0.5)',
            color: '#f0f0f0',
            fontSize: '0.84rem',
            lineHeight: 1.5
          }}
        >
          <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '8px' }}>
            <div>
              <div style={{ fontWeight: 700, color: '#f3c144' }}>{STRINGS.title}</div>
              <div style={{ color: '#bab19c', fontSize: '0.76rem' }}>{STRINGS.subtitle}</div>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label={STRINGS.close}
              style={{ background: 'transparent', border: 0, color: '#bab19c', cursor: 'pointer', fontSize: '1rem' }}
            >
              ✕
            </button>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', marginTop: '10px' }}>
            {questionIds.map((id) => (
              <div key={id} style={{ borderTop: '1px solid rgba(255,255,255,0.07)', paddingTop: '6px' }}>
                <button
                  type="button"
                  aria-expanded={Boolean(expanded[id])}
                  onClick={() => toggle(id)}
                  style={{ background: 'transparent', border: 0, color: '#f0f0f0', textAlign: 'left', width: '100%', padding: '4px 0', cursor: 'pointer', fontSize: '0.84rem', fontWeight: 600 }}
                >
                  {id === 'other' ? STRINGS.more : STRINGS.questions[id]}
                </button>
                {expanded[id] && <div style={{ color: '#d9d2c2', paddingBottom: '4px' }}>{renderAnswer(id)}</div>}
              </div>
            ))}
          </div>

          <button
            type="button"
            onClick={hide}
            style={{ marginTop: '10px', background: 'transparent', border: 0, color: '#7d7663', cursor: 'pointer', fontSize: '0.74rem', padding: 0 }}
          >
            {STRINGS.dismiss}
          </button>
        </div>
      )}

      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-label={STRINGS.launcherAria}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: '8px',
          padding: '10px 14px',
          borderRadius: '999px',
          background: 'linear-gradient(135deg, #f3c144, #e5a922)',
          color: '#111',
          border: 0,
          fontWeight: 700,
          fontSize: '0.82rem',
          cursor: 'pointer',
          boxShadow: '0 10px 24px rgba(0, 0, 0, 0.4)'
        }}
      >
        ♟️ {STRINGS.launcher}
      </button>
    </div>,
    document.body
  );
};

export default HelperBot;
