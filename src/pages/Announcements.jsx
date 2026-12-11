import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import Header from "../components/Header";
import Footer from "../components/Footer";
import { safeFetchJson } from "../utils/api";

const API_BASE = process.env.REACT_APP_API_URL || (process.env.NODE_ENV === "production" ? "" : window.location.origin);

const formatDate = (value) => {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
};

// One announcement, as a page of its own: the picture, the whole body, and the link the
// club attached to it. The homepage card is the short version of this.
export const AnnouncementDetailPage = () => {
  const { slug } = useParams();
  const [announcement, setAnnouncement] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let mounted = true;
    setLoading(true);
    setError("");
    safeFetchJson(`${API_BASE}/api/announcements/${encodeURIComponent(slug)}`)
      .then((data) => {
        if (!mounted) return;
        if (data?.error) {
          setError(data.error);
          setAnnouncement(null);
          return;
        }
        setAnnouncement(data);
      })
      .catch(() => { if (mounted) setError("This announcement could not be loaded."); })
      .finally(() => { if (mounted) setLoading(false); });
    return () => { mounted = false; };
  }, [slug]);

  return (
    <>
      <Header />
      <main className="announcements-page">
        <div className="announcements-shell">
          <Link to="/announcements" className="announcements-back">← All announcements</Link>
          {loading && <p className="announcements-muted">Loading…</p>}
          {!loading && error && <p className="announcements-muted">{error}</p>}
          {!loading && announcement && (
            <article className="announcement-detail">
              <div className="announcement-detail-head">
                <span className={`news-category-tag news-category-tag--${announcement.category}`}>{announcement.categoryLabel}</span>
                <span className="announcements-date">{formatDate(announcement.publishedAt)}</span>
              </div>
              <h1>{announcement.title}</h1>
              {announcement.image && (
                <img className="announcement-detail-image" src={announcement.image} alt="" loading="lazy" />
              )}
              <div className="announcement-detail-body">
                {String(announcement.body || "").split(/\n{2,}/).map((paragraph, index) => (
                  <p key={index}>{paragraph}</p>
                ))}
              </div>
              {announcement.link && (
                <a className="announcement-detail-cta" href={announcement.link}>
                  {announcement.linkLabel || "Open"} →
                </a>
              )}
            </article>
          )}
        </div>
      </main>
      <Footer />
    </>
  );
};

// Every published announcement, newest first, with the pinned one on top.
const AnnouncementsPage = () => {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let mounted = true;
    safeFetchJson(`${API_BASE}/api/announcements`)
      .then((data) => { if (mounted) setItems(Array.isArray(data) ? data : []); })
      .catch(() => { if (mounted) setItems([]); })
      .finally(() => { if (mounted) setLoading(false); });
    return () => { mounted = false; };
  }, []);

  return (
    <>
      <Header />
      <main className="announcements-page">
        <div className="announcements-shell">
          <header className="announcements-head">
            <span className="announcements-badge">📰 News &amp; Announcements</span>
            <h1>Everything the club has posted</h1>
            <p>Tournament news, Chess Hub updates and club notices, newest first.</p>
          </header>
          {loading && <p className="announcements-muted">Loading…</p>}
          {!loading && items.length === 0 && <p className="announcements-muted">Nothing has been published yet.</p>}
          <div className="announcements-grid">
            {items.map((item) => (
              <article key={item.id} className={`announcement-card${item.pinned ? " announcement-card--pinned" : ""}`}>
                {item.image && <img className="announcement-card-image" src={item.image} alt="" loading="lazy" />}
                <div className="announcement-card-body">
                  <div className="announcement-card-meta">
                    <span className={`news-category-tag news-category-tag--${item.category}`}>{item.categoryLabel}</span>
                    {item.pinned && <span className="announcement-pin">Pinned</span>}
                    <span className="announcements-date">{formatDate(item.publishedAt)}</span>
                  </div>
                  <h2><Link to={`/announcements/${item.slug}`}>{item.title}</Link></h2>
                  <p>{String(item.body || "").split(/\n{2,}/)[0]}</p>
                  <Link className="announcement-card-link" to={`/announcements/${item.slug}`}>Read the announcement →</Link>
                </div>
              </article>
            ))}
          </div>
        </div>
      </main>
      <Footer />
    </>
  );
};

export default AnnouncementsPage;
