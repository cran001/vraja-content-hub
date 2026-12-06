"use client";

import { FormEvent, useState, useEffect, useCallback } from 'react';
import { useToast } from '@/context/ToastContext';

interface ContentItem {
  id: string;
  name: string;
  title: string | null;
  content_type: string;
  thumbnail_url: string;
  original_url: string;
  visible_date: string | null;
  expires_on: string | null;
  is_sponsor: boolean;
  is_active: boolean;
  created_at: string;
  category_name: string | null;
}

const TYPE_OPTS = [
  { value: '', label: 'All Types' },
  { value: 'wallpaper', label: '🖼️ Wallpaper' },
  { value: 'darshan', label: '🌅 Darshan' },
  { value: 'event', label: '📅 Event' },
  { value: 'sponsor', label: '💼 Sponsor' },
];

const BADGE: Record<string, string> = {
  wallpaper: 'badge-wallpaper',
  darshan: 'badge-darshan',
  event: 'badge-event',
  sponsor: 'badge-sponsor',
};

const getAuthHeader = () => ({
  Authorization: `Bearer ${typeof window !== 'undefined' ? localStorage.getItem('authToken') ?? '' : ''}`,
});

export default function GalleryTab() {
  const { showToast } = useToast();
  const [items, setItems] = useState<ContentItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('');
  const [page, setPage] = useState(1);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [editing, setEditing] = useState<ContentItem | null>(null);
  const [editName, setEditName] = useState('');
  const [editTitle, setEditTitle] = useState('');
  const [editType, setEditType] = useState('wallpaper');
  const [editVisibleDate, setEditVisibleDate] = useState('');
  const [editExpiresOn, setEditExpiresOn] = useState('');
  const [editActive, setEditActive] = useState(false);
  const [savingEdit, setSavingEdit] = useState(false);

  const fetchItems = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ page: String(page), limit: '48' });
      if (filter) params.set('content_type', filter);
      const res = await fetch(`/api/admin/wallpapers?${params}`, {
        headers: getAuthHeader(),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.message || 'Failed to load gallery.');
      setItems(data.items ?? []);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load gallery.', 'error');
    } finally {
      setLoading(false);
    }
  }, [filter, page, showToast]);

  useEffect(() => { fetchItems(); }, [fetchItems]);

  const openEdit = (item: ContentItem) => {
    setEditing(item);
    setEditName(item.name);
    setEditTitle(item.title ?? '');
    setEditType(item.content_type);
    setEditVisibleDate(item.visible_date ?? '');
    setEditExpiresOn(item.expires_on ?? '');
    setEditActive(item.is_active);
  };

  const handleSaveEdit = async (e: FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    setSavingEdit(true);
    try {
      const res = await fetch('/api/admin/wallpapers', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...getAuthHeader() },
        body: JSON.stringify({
          id: editing.id,
          name: editName.trim(),
          title: editTitle.trim() || null,
          content_type: editType,
          is_sponsor: editType === 'sponsor',
          visible_date: editVisibleDate || null,
          expires_on: editExpiresOn || null,
          is_active: editActive,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || 'Failed to update item.');
      showToast('Media updated.');
      setEditing(null);
      fetchItems();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to update item.', 'error');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleToggle = async (item: ContentItem) => {
    setBusyId(item.id);
    const next = !item.is_active;
    setItems(prev => prev.map(row => (row.id === item.id ? { ...row, is_active: next } : row)));
    try {
      const res = await fetch('/api/admin/wallpapers', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...getAuthHeader() },
        body: JSON.stringify({ id: item.id, is_active: next }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || 'Failed to update visibility.');
      showToast(next ? 'Now live in app.' : 'Hidden from app.');
    } catch (err) {
      setItems(prev => prev.map(row => (row.id === item.id ? { ...row, is_active: item.is_active } : row)));
      showToast(err instanceof Error ? err.message : 'Failed to update visibility.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (id: string) => {
    if (!confirm('Delete this media record?')) return;
    setBusyId(id);
    try {
      const res = await fetch(`/api/admin/wallpapers?id=${id}&confirm=${id}`, {
        method: 'DELETE',
        headers: getAuthHeader(),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || 'Delete failed.');
      showToast('Deleted.', 'info');
      fetchItems();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Delete failed.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div>
      {editing && (
        <form className="card" onSubmit={handleSaveEdit} style={{ marginBottom: '20px', maxWidth: '640px' }}>
          <div className="toolbar" style={{ marginBottom: '12px' }}>
            <h3 className="card-title" style={{ marginBottom: 0 }}>Edit Media</h3>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setEditing(null)}>Cancel</button>
          </div>
          <div className="grid-2">
            <label className="form-group">
              <span className="form-label">Name *</span>
              <input className="form-input" value={editName} onChange={e => setEditName(e.target.value)} required />
            </label>
            <label className="form-group">
              <span className="form-label">Title</span>
              <input className="form-input" value={editTitle} onChange={e => setEditTitle(e.target.value)} />
            </label>
          </div>
          <div className="grid-3" style={{ marginTop: '12px' }}>
            <label className="form-group">
              <span className="form-label">Content Type</span>
              <select className="form-select" value={editType} onChange={e => setEditType(e.target.value)}>
                <option value="wallpaper">wallpaper</option>
                <option value="darshan">darshan</option>
                <option value="event">event</option>
                <option value="sponsor">sponsor</option>
              </select>
            </label>
            <label className="form-group">
              <span className="form-label">Visible Date</span>
              <input className="form-input" type="date" value={editVisibleDate} onChange={e => setEditVisibleDate(e.target.value)} />
            </label>
            <label className="form-group">
              <span className="form-label">Expires On</span>
              <input className="form-input" type="date" value={editExpiresOn} onChange={e => setEditExpiresOn(e.target.value)} />
            </label>
          </div>
          <div style={{ marginTop: '14px', display: 'flex', gap: '16px', alignItems: 'center' }}>
            <div className="toggle-wrap" onClick={() => setEditActive(!editActive)} role="presentation">
              <div className={`toggle ${editActive ? 'on' : ''}`} />
              <span className="toggle-label">{editActive ? 'Live' : 'Hidden'}</span>
            </div>
            <button type="submit" className="btn btn-primary btn-sm" disabled={savingEdit}>
              {savingEdit ? 'Saving…' : '💾 Save'}
            </button>
          </div>
        </form>
      )}

      <div style={{ display: 'flex', gap: '10px', marginBottom: '20px', flexWrap: 'wrap' }}>
        {TYPE_OPTS.map(o => (
          <button
            key={o.value}
            className={`btn btn-sm ${filter === o.value ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => { setFilter(o.value); setPage(1); }}
          >
            {o.label}
          </button>
        ))}
        <button className="btn btn-sm btn-secondary" style={{ marginLeft: 'auto' }} onClick={fetchItems}>🔄 Refresh</button>
      </div>

      {loading ? (
        <div style={{ textAlign: 'center', padding: '60px' }}><span className="spinner" /></div>
      ) : items.length === 0 ? (
        <div className="empty-state"><div className="empty-icon">🖼️</div><p className="empty-text">No content found</p></div>
      ) : (
        <div className="grid-4">
          {items.map(item => (
            <div key={item.id} className="img-card">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={item.thumbnail_url} alt={item.name} />
              <div className="img-card-body">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'start', gap: '4px' }}>
                  <div className="img-card-name" style={{ flex: 1 }}>{item.title || item.name}</div>
                  <span className={`badge ${BADGE[item.content_type] || 'badge-wallpaper'}`}>{item.content_type}</span>
                </div>
                <div className="img-card-meta" style={{ marginTop: '4px' }}>
                  <span className={`badge ${item.is_active ? 'badge-sponsor' : 'badge-darshan'}`}>
                    {item.is_active ? 'Live' : 'Hidden'}
                  </span>
                </div>
                {item.category_name && <div className="img-card-meta" style={{ marginTop: '4px' }}>📂 {item.category_name}</div>}
                {item.visible_date && <div className="img-card-meta">📅 {item.visible_date}</div>}
                <div className="img-card-actions" style={{ marginTop: '10px', flexWrap: 'wrap' }}>
                  <a href={item.original_url} target="_blank" rel="noopener noreferrer" className="btn btn-sm btn-secondary">View</a>
                  <button className="btn btn-sm btn-secondary" onClick={() => openEdit(item)}>✏️</button>
                  <button
                    className="btn btn-sm btn-secondary"
                    onClick={() => handleToggle(item)}
                    disabled={busyId === item.id}
                  >
                    {item.is_active ? 'Hide' : 'Show'}
                  </button>
                  <button
                    className="btn btn-sm btn-danger"
                    onClick={() => handleDelete(item.id)}
                    disabled={busyId === item.id}
                    style={{ marginLeft: 'auto' }}
                  >
                    {busyId === item.id ? <span className="spinner" /> : '✕'}
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      <div style={{ display: 'flex', justifyContent: 'center', gap: '10px', marginTop: '28px' }}>
        <button className="btn btn-sm btn-secondary" disabled={page === 1} onClick={() => setPage(p => p - 1)}>← Prev</button>
        <span style={{ alignSelf: 'center', fontSize: '0.85rem', color: 'var(--text-secondary)' }}>Page {page}</span>
        <button className="btn btn-sm btn-secondary" disabled={items.length < 48} onClick={() => setPage(p => p + 1)}>Next →</button>
      </div>
    </div>
  );
}
