import { useCallback, useEffect, useState } from "react";
import { safeFetchJson, compressImage } from "../utils/api";
import { withAuthHeader } from "../utils/authHeaders";
import "./AnnouncementAdmin.css";

const API_BASE = process.env.REACT_APP_API_URL || (process.env.NODE_ENV === "production" ? "" : window.location.origin);

const EMPTY_FORM = {
  title: "",
  body: "",
  category: "club",
  categoryLabel: "Club",
  link: "",
  linkLabel: "",
  pinned: false
};

const CATEGORIES = [
  { value: "club", label: "Club" },
  { value: "tournament", label: "Tournament" },
  { value: "puzzle", label: "Puzzle Challenge" },
  { value: "chesshub", label: "Chess Hub" },
  { value: "recruitment", label: "Join Us" }
];

// The homepage cards, edited here instead of in the code. Staff can write and save a
// draft; publishing and deleting are admin actions because they change what members see.
const AnnouncementAdmin = ({ canPublish = false }) => {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [editingId, setEditingId] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [imageData, setImageData] = useState("");
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await safeFetchJson(`${API_BASE}/api/admin/announcements`, { headers: withAuthHeader() });
      if (data?.error) { setError(data.error); setItems([]); return; }
      setItems(Array.isArray(data) ? data : []);
    } catch (err) {
      setError("Could not load the announcements.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const startNew = () => {
    setEditingId(null);
    setForm(EMPTY_FORM);
    setImageData("");
    setNotice("");
  };

  const startEdit = (item) => {
    setEditingId(item.id);
    setForm({
      title: item.title || "",
      body: item.body || "",
      category: item.category || "club",
      categoryLabel: item.categoryLabel || "Club",
      link: item.link || "",
      linkLabel: item.linkLabel || "",
      pinned: Boolean(item.pinned)
    });
    setImageData("");
    setNotice("");
  };

  const handleImage = async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await compressImage(file, 1200, 700, 0.82);
      setImageData(compressed);
    } catch (err) {
      setError("That picture could not be read.");
    }
  };

  const save = async () => {
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const payload = { ...form };
      const url = editingId ? `${API_BASE}/api/admin/announcements/${editingId}` : `${API_BASE}/api/admin/announcements`;
      const saved = await safeFetchJson(url, {
        method: editingId ? "PUT" : "POST",
        headers: withAuthHeader({ "Content-Type": "application/json" }),
        body: JSON.stringify(payload)
      });
      if (saved?.error) { setError(saved.error); return; }
      if (imageData && saved?.id) {
        const withImage = await safeFetchJson(`${API_BASE}/api/admin/announcements/${saved.id}/image`, {
          method: "POST",
          headers: withAuthHeader({ "Content-Type": "application/json" }),
          body: JSON.stringify({ image: imageData })
        });
        if (withImage?.error) { setError(withImage.error); return; }
      }
      setNotice(editingId ? "Saved." : "Draft created.");
      setEditingId(saved?.id || null);
      setImageData("");
      await load();
    } catch (err) {
      setError("Could not save the announcement.");
    } finally {
      setSaving(false);
    }
  };

  const setPublished = async (item, publish) => {
    setError("");
    const result = await safeFetchJson(`${API_BASE}/api/admin/announcements/${item.id}/publish`, {
      method: "PUT",
      headers: withAuthHeader({ "Content-Type": "application/json" }),
      body: JSON.stringify({ publish })
    }).catch(() => null);
    if (!result || result.error) { setError(result?.error || "Could not change the announcement."); return; }
    setNotice(publish ? "Published." : "Unpublished.");
    await load();
  };

  const remove = async (item) => {
    if (typeof window !== "undefined" && !window.confirm(`Delete "${item.title}"? This cannot be undone.`)) return;
    const result = await safeFetchJson(`${API_BASE}/api/admin/announcements/${item.id}`, {
      method: "DELETE",
      headers: withAuthHeader()
    }).catch(() => null);
    if (!result || result.error) { setError(result?.error || "Could not delete the announcement."); return; }
    if (editingId === item.id) startNew();
    setNotice("Deleted.");
    await load();
  };

  return (
    <section className="announcement-admin">
      <header className="announcement-admin-head">
        <div>
          <h2>📰 Announcements</h2>
          <p>These are the cards in the homepage News &amp; Announcements section. Drafts stay private until published.</p>
        </div>
        <button type="button" className="chub-admin-btn secondary" onClick={startNew}>New announcement</button>
      </header>

      {error && <p className="announcement-admin-error">{error}</p>}
      {notice && <p className="announcement-admin-notice">{notice}</p>}

      <div className="announcement-admin-grid">
        <div className="announcement-admin-list">
          {loading && <p>Loading…</p>}
          {!loading && items.length === 0 && <p>No announcements yet.</p>}
          {items.map((item) => (
            <div key={item.id} className={`announcement-admin-row${item.pinned ? " pinned" : ""}`}>
              <div className="announcement-admin-row-head">
                <strong className="announcement-admin-row-title">{item.title}</strong>
                <span className={`announcement-admin-status announcement-admin-status--${item.status === "published" ? "published" : "draft"}`}>
                  {item.status === "published" ? "Published" : "Draft"}
                </span>
              </div>
              <div className="announcement-admin-row-body">
                {item.image
                  ? <img className="announcement-admin-thumb" src={item.image} alt="" loading="lazy" />
                  : <span className="announcement-admin-noimg">No picture</span>}
                <span className="announcement-admin-row-meta">
                  {item.categoryLabel}
                  {item.status === "published" && item.date ? ` · ${item.date}` : ""}
                  {item.pinned ? " · Pinned" : ""}
                </span>
                <div className="announcement-admin-row-actions">
                  <button type="button" onClick={() => startEdit(item)}>Edit</button>
                  {canPublish && (
                    item.status === "published"
                      ? <button type="button" onClick={() => setPublished(item, false)}>Unpublish</button>
                      : <button type="button" onClick={() => setPublished(item, true)}>Publish</button>
                  )}
                  {canPublish && <button type="button" className="danger" onClick={() => remove(item)}>Delete</button>}
                </div>
              </div>
            </div>
          ))}
        </div>

        <form className="announcement-admin-editor announcement-admin-form" onSubmit={(event) => { event.preventDefault(); save(); }}>
          <h3>{editingId ? "Edit announcement" : "New announcement"}</h3>
          <label>
            Title
            <input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} maxLength={140} required />
          </label>
          <label>
            Body
            <textarea value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} rows={6} maxLength={8000} />
          </label>
          <label>
            Category
            <select
              value={form.category}
              onChange={(e) => {
                const chosen = CATEGORIES.find((c) => c.value === e.target.value) || CATEGORIES[0];
                setForm({ ...form, category: chosen.value, categoryLabel: chosen.label });
              }}
            >
              {CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
            </select>
          </label>
          <label>
            Link
            <input value={form.link} onChange={(e) => setForm({ ...form, link: e.target.value })} placeholder="/chesshub or https://…" />
          </label>
          <label>
            Link label
            <input value={form.linkLabel} onChange={(e) => setForm({ ...form, linkLabel: e.target.value })} placeholder="Open Chess Hub" />
          </label>
          <label className="announcement-admin-check">
            <input type="checkbox" checked={form.pinned} onChange={(e) => setForm({ ...form, pinned: e.target.checked })} />
            Pin to the top of the homepage
          </label>
          <div className="announcement-admin-picture">
            <label>
              Picture
              <input type="file" accept="image/png,image/jpeg,image/webp" onChange={handleImage} />
            </label>
            {imageData && (
              <>
                <img className="announcement-admin-preview" src={imageData} alt="The picture that will be published" />
                <div className="announcement-admin-picture-actions">
                  <button type="button" className="announcement-admin-remove" onClick={() => setImageData("")}>Remove this picture</button>
                </div>
              </>
            )}
          </div>
          <div className="announcement-admin-save">
            <button type="submit" className="chub-admin-btn" disabled={saving}>{saving ? "Saving…" : "Save draft"}</button>
          </div>
        </form>
      </div>
    </section>
  );
};

export default AnnouncementAdmin;
