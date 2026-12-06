"use client";

import { uploadKey } from '@/lib/uploadKey';
import { useState, useRef, ChangeEvent, useEffect, useCallback } from 'react';
import { useToast } from '@/context/ToastContext';

interface Sponsor {
  id: string;
  name: string;
  title: string | null;
  thumbnail_url: string;
  original_url: string;
  is_active: boolean;
  created_at: string;
}

const getAuthHeader = () => ({
  Authorization: `Bearer ${typeof window !== 'undefined' ? localStorage.getItem('authToken') ?? '' : ''}`,
});

export default function SponsorManager() {
  const { showToast } = useToast();
  const inputRef = useRef<HTMLInputElement>(null);
  const [sponsors, setSponsors] = useState<Sponsor[]>([]);
  const [loading, setLoading] = useState(true);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState('');
  const [name, setName] = useState('');
  const [uploading, setUploading] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const fetchSponsors = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/admin/wallpapers?content_type=sponsor', {
        headers: getAuthHeader(),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.message || 'Failed to load sponsors.');
      setSponsors(data.items ?? []);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load sponsors.', 'error');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => { fetchSponsors(); }, [fetchSponsors]);

  const handleFile = (fl: FileList | null) => {
    if (!fl || fl.length === 0) return;
    if (preview) URL.revokeObjectURL(preview);
    setFile(fl[0]);
    setPreview(URL.createObjectURL(fl[0]));
  };

  const handleUpload = async () => {
    if (!file) { showToast('Select an image.', 'error'); return; }
    if (!name.trim()) { showToast('Enter a sponsor name.', 'error'); return; }
    setUploading(true);
    const fd = new FormData();
    fd.append('image_0', file);
    fd.append('name', name.trim());
    fd.append('content_type', 'sponsor');
    fd.append('is_sponsor', 'true');
    try {
      const res = await fetch('/api/admin/wallpapers', {
        method: 'POST',
        headers: { 'Idempotency-Key': uploadKey(file, fd), ...getAuthHeader() },
        body: fd,
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || 'Upload failed.');
      showToast('Sponsor uploaded!');
      if (preview) URL.revokeObjectURL(preview);
      setFile(null);
      setPreview('');
      setName('');
      fetchSponsors();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Upload failed.', 'error');
    } finally {
      setUploading(false);
    }
  };

  const handleToggle = async (s: Sponsor) => {
    setTogglingId(s.id);
    try {
      const res = await fetch('/api/admin/wallpapers', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...getAuthHeader() },
        body: JSON.stringify({ id: s.id, is_active: !s.is_active }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || 'Toggle failed.');
      showToast(`Sponsor ${!s.is_active ? 'activated' : 'deactivated'}.`, 'info');
      fetchSponsors();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Toggle failed.', 'error');
    } finally {
      setTogglingId(null);
    }
  };

  const handleDelete = async (id: string) => {
    if (!confirm('Delete this sponsor banner?')) return;
    setDeletingId(id);
    try {
      const res = await fetch(`/api/admin/wallpapers?id=${id}&confirm=${id}`, {
        method: 'DELETE',
        headers: getAuthHeader(),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || 'Delete failed.');
      showToast('Sponsor deleted.', 'info');
      fetchSponsors();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Delete failed.', 'error');
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div style={{ display: 'grid', gridTemplateColumns: '1fr 320px', gap: '24px', alignItems: 'start' }}>
      <div>
        <h3 className="card-title">Active Sponsor Banners</h3>
        {loading ? (
          <div style={{ textAlign: 'center', padding: '40px' }}><span className="spinner" /></div>
        ) : sponsors.length === 0 ? (
          <div className="empty-state"><div className="empty-icon">💼</div><p className="empty-text">No sponsors yet</p></div>
        ) : (
          <div className="grid-3">
            {sponsors.map(s => (
              <div key={s.id} className="img-card">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={s.thumbnail_url} alt={s.name} />
                <div className="img-card-body">
                  <div className="img-card-name">{s.name}</div>
                  <div className="img-card-meta">{new Date(s.created_at).toLocaleDateString()}</div>
                  <div className="img-card-actions" style={{ flexWrap: 'wrap' }}>
                    <div
                      className="toggle-wrap"
                      style={{ cursor: 'pointer' }}
                      onClick={() => handleToggle(s)}
                    >
                      {togglingId === s.id
                        ? <span className="spinner" />
                        : <div className={`toggle ${s.is_active ? 'on' : ''}`} />
                      }
                      <span className="toggle-label" style={{ fontSize: '0.72rem' }}>
                        {s.is_active ? 'Live' : 'Off'}
                      </span>
                    </div>
                    <button
                      className="btn btn-sm btn-danger"
                      onClick={() => handleDelete(s.id)}
                      disabled={deletingId === s.id}
                    >
                      {deletingId === s.id ? <span className="spinner" /> : '✕'}
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
        <h3 className="card-title">Add Sponsor</h3>
        <div className="drop-zone" style={{ padding: '24px' }} onClick={() => inputRef.current?.click()}>
          {preview
            /* eslint-disable-next-line @next/next/no-img-element */
            ? <img src={preview} alt="preview" style={{ maxHeight: '120px', borderRadius: '8px', objectFit: 'cover' }} />
            : <><div className="drop-zone-icon">💼</div><div className="drop-zone-hint">Click to select banner</div></>
          }
          <input ref={inputRef} type="file" accept="image/*" hidden onChange={(e: ChangeEvent<HTMLInputElement>) => handleFile(e.target.files)} />
        </div>
        <div className="form-group">
          <label className="form-label">Sponsor Name</label>
          <input className="form-input" value={name} onChange={e => setName(e.target.value)} placeholder="e.g. ISKCON Mayapur" />
        </div>
        <button className="btn btn-primary" onClick={handleUpload} disabled={uploading || !file} style={{ justifyContent: 'center' }}>
          {uploading ? <><span className="spinner" /> Uploading…</> : '💼 Add Sponsor'}
        </button>
      </div>
    </div>
  );
}
