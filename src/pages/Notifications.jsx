import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowLeft, Bell, CheckCheck, Trash2 } from "lucide-react";
import Header from "../components/Header";
import Footer from "../components/Footer";
import { withAuthHeader } from "../utils/authHeaders";
import {
  API_BASE,
  dayGroupLabel,
  notificationBody,
  notificationIcon,
  notificationTitle,
  relativeTime
} from "../utils/notifications";
import "./Notifications.css";

const PAGE_SIZE = 20;

const openDestination = (navigate, link) => {
  if (!link || link === '#' || String(link).trim() === '') return;
  const target = String(link).trim();
  if (target.startsWith('http://') || target.startsWith('https://')) {
    window.open(target, '_blank', 'noopener,noreferrer');
    return;
  }
  navigate(target.startsWith('/') ? target : `/${target}`);
};

export default function Notifications() {
  const navigate = useNavigate();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [items, setItems] = useState([]);
  const [total, setTotal] = useState(0);
  const [totalUnread, setTotalUnread] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [nextOffset, setNextOffset] = useState(0);
  const [filter, setFilter] = useState('all');
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async (whichFilter, offset) => {
    const params = new URLSearchParams({ limit: String(PAGE_SIZE), offset: String(offset), filter: whichFilter });
    const res = await fetch(`${API_BASE}/api/notifications?${params.toString()}`, { headers: withAuthHeader() });
    if (!res.ok) throw new Error(res.status === 401 ? 'Your session ended. Sign in again to see your notifications.' : 'Could not load your notifications.');
    return res.json();
  }, []);

  const refresh = useCallback(async (whichFilter) => {
    setLoading(true);
    setError('');
    try {
      const data = await load(whichFilter, 0);
      setItems(Array.isArray(data.items) ? data.items : []);
      setTotal(data.total || 0);
      setTotalUnread(data.totalUnread || 0);
      setHasMore(Boolean(data.hasMore));
      setNextOffset(data.nextOffset || 0);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [load]);

  useEffect(() => { refresh(filter); }, [refresh, filter]);

  const loadMore = async () => {
    setLoadingMore(true);
    try {
      const data = await load(filter, nextOffset);
      setItems((prev) => [...prev, ...(Array.isArray(data.items) ? data.items : [])]);
      setTotal(data.total || 0);
      setTotalUnread(data.totalUnread || 0);
      setHasMore(Boolean(data.hasMore));
      setNextOffset(data.nextOffset || 0);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoadingMore(false);
    }
  };

  const markAllRead = async () => {
    setItems((prev) => (filter === 'unread' ? [] : prev.map((n) => ({ ...n, read: true }))));
    setTotalUnread(0);
    try {
      await fetch(`${API_BASE}/api/notifications/mark-read`, {
        method: 'POST',
        headers: withAuthHeader({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({})
      });
    } catch (e) {
      refresh(filter);
    }
  };

  const markOneRead = async (id) => {
    // Under the Unread filter a row that is read belongs to the other list, so it leaves this one.
    setItems((prev) => (filter === 'unread'
      ? prev.filter((n) => n._id !== id)
      : prev.map((n) => (n._id === id ? { ...n, read: true } : n))));
    setTotalUnread((prev) => Math.max(0, prev - 1));
    try {
      await fetch(`${API_BASE}/api/notifications/mark-one-read`, {
        method: 'POST',
        headers: withAuthHeader({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ id })
      });
    } catch (e) {
      refresh(filter);
    }
  };

  const remove = async (event, n) => {
    event.stopPropagation();
    setItems((prev) => prev.filter((row) => row._id !== n._id));
    setTotal((prev) => Math.max(0, prev - 1));
    if (!n.read) setTotalUnread((prev) => Math.max(0, prev - 1));
    try {
      await fetch(`${API_BASE}/api/notifications/${n._id}`, { method: 'DELETE', headers: withAuthHeader() });
    } catch (e) {
      refresh(filter);
    }
  };

  const openRow = (n) => {
    if (!n.read) markOneRead(n._id);
    openDestination(navigate, n.link);
  };

  const groups = useMemo(() => {
    const order = ['Today', 'Yesterday', 'Earlier'];
    const buckets = new Map();
    items.forEach((n) => {
      const label = dayGroupLabel(n.createdAt);
      if (!buckets.has(label)) buckets.set(label, []);
      buckets.get(label).push(n);
    });
    return order.filter((label) => buckets.has(label)).map((label) => ({ label, rows: buckets.get(label) }));
  }, [items]);

  const unreadOnScreen = items.filter((n) => !n.read).length;

  return (
    <div className="notifications-wrapper">
      <Header sidebarOpen={sidebarOpen} toggleSidebar={() => setSidebarOpen(!sidebarOpen)} />

      <main className="notifications-page">
        <div className="notifications-page-head">
          <div className="notifications-page-titles">
            <button type="button" className="notifications-back" onClick={() => navigate(-1)} aria-label="Go back">
              <ArrowLeft size={18} />
            </button>
            <div>
              <h1>Notifications</h1>
              <p>Announcements, tournaments and match alerts for your account.</p>
            </div>
          </div>
          <button
            type="button"
            className="notifications-mark-all"
            onClick={markAllRead}
            disabled={totalUnread === 0}
          >
            <CheckCheck size={15} />
            <span>Mark all as read</span>
          </button>
        </div>

        <div className="notifications-filters" role="tablist" aria-label="Filter notifications">
          <button
            type="button"
            role="tab"
            aria-selected={filter === 'all'}
            className={`notifications-chip ${filter === 'all' ? 'active' : ''}`}
            onClick={() => setFilter('all')}
          >
            All
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={filter === 'unread'}
            className={`notifications-chip ${filter === 'unread' ? 'active' : ''}`}
            onClick={() => setFilter('unread')}
          >
            Unread
            {totalUnread > 0 && <span className="notifications-chip-count">{totalUnread}</span>}
          </button>
        </div>

        {error && <div className="notifications-error">{error}</div>}

        {loading ? (
          <div className="notifications-skeleton" aria-hidden="true">
            {[0, 1, 2, 3].map((i) => <div key={i} className="notifications-skeleton-row" />)}
          </div>
        ) : items.length === 0 ? (
          <div className="notifications-empty">
            <span className="notifications-empty-icon"><Bell size={22} /></span>
            {filter === 'unread' ? (
              <>
                <h2>You&apos;re all caught up</h2>
                <p>Nothing unread right now. New match alerts and announcements will show up here.</p>
              </>
            ) : (
              <>
                <h2>No notifications yet</h2>
                <p>When the club posts an announcement, opens a tournament or schedules one of your matches, it lands here.</p>
              </>
            )}
          </div>
        ) : (
          <div className="notifications-groups">
            {groups.map((group) => (
              <section key={group.label} className="notifications-group">
                <h2 className="notifications-group-label">{group.label}</h2>
                <div className="notifications-rows">
                  {group.rows.map((n) => (
                    <div
                      key={n._id}
                      className={`notifications-row ${n.read ? 'read' : 'unread'}`}
                      role="button"
                      tabIndex={0}
                      onClick={() => openRow(n)}
                      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openRow(n); } }}
                    >
                      <span className="notifications-row-icon" aria-hidden="true">{notificationIcon(n.type)}</span>
                      <div className="notifications-row-text">
                        <div className="notifications-row-top">
                          <span className="notifications-row-title">{notificationTitle(n)}</span>
                          {!n.read && <span className="notifications-unread-dot" aria-label="Unread" />}
                        </div>
                        {notificationBody(n) && <p className="notifications-row-body">{notificationBody(n)}</p>}
                        <span className="notifications-row-time">{relativeTime(n.createdAt)}</span>
                      </div>
                      <button
                        type="button"
                        className="notifications-row-delete"
                        onClick={(e) => remove(e, n)}
                        aria-label="Delete notification"
                        title="Delete"
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  ))}
                </div>
              </section>
            ))}

            <div className="notifications-foot">
              <span>
                Showing {items.length} of {total}{unreadOnScreen > 0 ? ` · ${unreadOnScreen} unread on this page` : ''}
              </span>
              {hasMore && (
                <button type="button" className="notifications-more" onClick={loadMore} disabled={loadingMore}>
                  {loadingMore ? 'Loading…' : 'Load older notifications'}
                </button>
              )}
            </div>
          </div>
        )}
      </main>

      <Footer />
    </div>
  );
}
