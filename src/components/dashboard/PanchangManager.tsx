"use client";

import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { useToast } from '@/context/ToastContext';
import { validatePanchangEntry } from '@/lib/panchang';

export interface PanchangEntryRow {
  id: string;
  panchang_date: string;
  location_key: string;
  timezone: string;
  tithi: string;
  paksha: string | null;
  nakshatra: string | null;
  yoga: string | null;
  karana: string | null;
  sunrise: string | null;
  sunset: string | null;
  moonrise: string | null;
  rahu_kaal: string | null;
  abhijit_muhurat: string | null;
  vikram_samvat: string | null;
  hindu_month: string | null;
  notes: string | null;
  is_active: boolean;
}

interface FormState {
  panchangDate: string;
  locationKey: string;
  timezone: string;
  tithi: string;
  paksha: string;
  nakshatra: string;
  yoga: string;
  karana: string;
  sunrise: string;
  sunset: string;
  moonrise: string;
  rahuKaal: string;
  abhijitMuhurat: string;
  vikramSamvat: string;
  hinduMonth: string;
  notes: string;
  isActive: boolean;
}

const todayIst = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

const emptyForm = (): FormState => ({
  panchangDate: todayIst(),
  locationKey: 'global',
  timezone: 'Asia/Kolkata',
  tithi: '',
  paksha: '',
  nakshatra: '',
  yoga: '',
  karana: '',
  sunrise: '',
  sunset: '',
  moonrise: '',
  rahuKaal: '',
  abhijitMuhurat: '',
  vikramSamvat: '',
  hinduMonth: '',
  notes: '',
  isActive: true,
});

function formFromRow(row: PanchangEntryRow): FormState {
  return {
    panchangDate: row.panchang_date,
    locationKey: row.location_key,
    timezone: row.timezone,
    tithi: row.tithi,
    paksha: row.paksha ?? '',
    nakshatra: row.nakshatra ?? '',
    yoga: row.yoga ?? '',
    karana: row.karana ?? '',
    sunrise: row.sunrise ?? '',
    sunset: row.sunset ?? '',
    moonrise: row.moonrise ?? '',
    rahuKaal: row.rahu_kaal ?? '',
    abhijitMuhurat: row.abhijit_muhurat ?? '',
    vikramSamvat: row.vikram_samvat ?? '',
    hinduMonth: row.hindu_month ?? '',
    notes: row.notes ?? '',
    isActive: row.is_active,
  };
}

async function readErrorMessage(res: Response, fallback: string): Promise<string> {
  try {
    const data = await res.json();
    return data?.message || fallback;
  } catch {
    return fallback;
  }
}

export default function PanchangManager() {
  const { showToast } = useToast();

  const [entries, setEntries] = useState<PanchangEntryRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [locationFilter, setLocationFilter] = useState('');

  const [editingId, setEditingId] = useState<string | null | 'new'>(null);
  const [form, setForm] = useState<FormState>(emptyForm);
  const [errors, setErrors] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadEntries = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (from) params.set('from', from);
      if (to) params.set('to', to);
      if (locationFilter.trim()) params.set('location_key', locationFilter.trim());
      const suffix = params.toString() ? `?${params}` : '';
      const res = await fetch(`/api/admin/panchang${suffix}`, {
        headers: { Authorization: `Bearer ${localStorage.getItem('authToken')}` },
      });
      if (!res.ok) throw new Error(await readErrorMessage(res, 'Failed to load Panchang entries.'));
      setEntries((await res.json()).items ?? []);
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Failed to load Panchang entries.', 'error');
    } finally {
      setLoading(false);
    }
  }, [from, to, locationFilter, showToast]);

  useEffect(() => {
    loadEntries();
  }, [loadEntries]);

  const liveCount = useMemo(() => entries.filter(e => e.is_active).length, [entries]);

  const openNew = () => {
    setEditingId('new');
    setForm(emptyForm());
    setErrors([]);
  };

  const openEdit = (row: PanchangEntryRow) => {
    setEditingId(row.id);
    setForm(formFromRow(row));
    setErrors([]);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const validated = validatePanchangEntry(form);
    if (!validated.ok) {
      setErrors(validated.errors);
      showToast(validated.errors[0], 'error');
      return;
    }
    setErrors([]);
    setSaving(true);
    try {
      const isEdit = editingId !== null && editingId !== 'new';
      const res = await fetch('/api/admin/panchang', {
        method: isEdit ? 'PUT' : 'POST',
        headers: {
          Authorization: `Bearer ${localStorage.getItem('authToken')}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(isEdit ? { id: editingId, ...validated.value } : validated.value),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        if (Array.isArray(data?.errors)) setErrors(data.errors);
        throw new Error(data?.message ?? 'Failed to save Panchang entry.');
      }
      showToast(isEdit ? 'Panchang entry updated.' : 'Panchang entry created.');
      setEditingId(null);
      await loadEntries();
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Failed to save Panchang entry.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (row: PanchangEntryRow) => {
    setBusyId(row.id);
    const next = !row.is_active;
    setEntries(prev => prev.map(item => (item.id === row.id ? { ...item, is_active: next } : item)));
    try {
      const res = await fetch('/api/admin/panchang', {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${localStorage.getItem('authToken')}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ id: row.id, is_active: next }),
      });
      if (!res.ok) throw new Error(await readErrorMessage(res, 'Failed to update Panchang visibility.'));
      const updated = await res.json();
      setEntries(prev => prev.map(item => (item.id === row.id ? updated : item)));
    } catch (error) {
      setEntries(prev => prev.map(item => (item.id === row.id ? { ...item, is_active: row.is_active } : item)));
      showToast(error instanceof Error ? error.message : 'Failed to update Panchang visibility.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (row: PanchangEntryRow) => {
    if (!confirm(`Delete Panchang entry for ${row.panchang_date} (${row.location_key})?`)) return;
    setBusyId(row.id);
    try {
      const res = await fetch(`/api/admin/panchang?id=${row.id}&confirm=${row.id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${localStorage.getItem('authToken')}` },
      });
      if (!res.ok) throw new Error(await readErrorMessage(res, 'Failed to delete Panchang entry.'));
      setEntries(prev => prev.filter(item => item.id !== row.id));
      showToast('Panchang entry deleted.');
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Failed to delete Panchang entry.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  if (editingId) {
    const isEdit = editingId !== 'new';
    return (
      <form className="card" onSubmit={handleSubmit} style={{ maxWidth: '820px' }}>
        <div className="toolbar" style={{ marginBottom: '12px' }}>
          <h3 className="card-title" style={{ marginBottom: 0 }}>
            {isEdit ? 'Edit Panchang Entry' : 'New Panchang Entry'}
          </h3>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setEditingId(null)}>
            ← Back to list
          </button>
        </div>

        {errors.length > 0 && (
          <div className="card" style={{ borderColor: 'rgba(248,113,113,0.4)', background: 'rgba(248,113,113,0.08)', marginBottom: '16px' }}>
            <ul style={{ margin: 0, paddingLeft: '18px', fontSize: '0.85rem', color: 'var(--danger)' }}>
              {errors.map((err, idx) => <li key={idx}>{err}</li>)}
            </ul>
          </div>
        )}

        <div className="grid-3">
          <div className="form-group">
            <label className="form-label" htmlFor="panchang-date">Date *</label>
            <input
              id="panchang-date"
              className="form-input"
              type="date"
              value={form.panchangDate}
              onChange={e => setForm(f => ({ ...f, panchangDate: e.target.value }))}
              required
            />
          </div>
          <div className="form-group">
            <label className="form-label" htmlFor="panchang-location">Location key *</label>
            <input
              id="panchang-location"
              className="form-input"
              value={form.locationKey}
              onChange={e => setForm(f => ({ ...f, locationKey: e.target.value }))}
              placeholder="e.g. global, vrindavan, mayapur"
              required
            />
          </div>
          <div className="form-group">
            <label className="form-label" htmlFor="panchang-tz">IANA Timezone *</label>
            <input
              id="panchang-tz"
              className="form-input"
              value={form.timezone}
              onChange={e => setForm(f => ({ ...f, timezone: e.target.value }))}
              placeholder="Asia/Kolkata"
              required
            />
          </div>
        </div>

        <div className="grid-3" style={{ marginTop: '14px' }}>
          <div className="form-group">
            <label className="form-label" htmlFor="panchang-tithi">Tithi *</label>
            <input
              id="panchang-tithi"
              className="form-input"
              value={form.tithi}
              onChange={e => setForm(f => ({ ...f, tithi: e.target.value }))}
              placeholder="e.g. Shukla Ekadashi"
              required
            />
          </div>
          <div className="form-group">
            <label className="form-label" htmlFor="panchang-paksha">Paksha</label>
            <select
              id="panchang-paksha"
              className="form-select"
              value={form.paksha}
              onChange={e => setForm(f => ({ ...f, paksha: e.target.value }))}
            >
              <option value="">— Select —</option>
              <option value="Shukla">Shukla</option>
              <option value="Krishna">Krishna</option>
            </select>
          </div>
          <div className="form-group">
            <label className="form-label" htmlFor="panchang-month">Hindu Month (Masa)</label>
            <input
              id="panchang-month"
              className="form-input"
              value={form.hinduMonth}
              onChange={e => setForm(f => ({ ...f, hinduMonth: e.target.value }))}
              placeholder="e.g. Margashirsha"
            />
          </div>
        </div>

        <div className="grid-3" style={{ marginTop: '14px' }}>
          <div className="form-group">
            <label className="form-label" htmlFor="panchang-nakshatra">Nakshatra</label>
            <input
              id="panchang-nakshatra"
              className="form-input"
              value={form.nakshatra}
              onChange={e => setForm(f => ({ ...f, nakshatra: e.target.value }))}
              placeholder="e.g. Rohini"
            />
          </div>
          <div className="form-group">
            <label className="form-label" htmlFor="panchang-yoga">Yoga</label>
            <input
              id="panchang-yoga"
              className="form-input"
              value={form.yoga}
              onChange={e => setForm(f => ({ ...f, yoga: e.target.value }))}
              placeholder="e.g. Siddha"
            />
          </div>
          <div className="form-group">
            <label className="form-label" htmlFor="panchang-karana">Karana</label>
            <input
              id="panchang-karana"
              className="form-input"
              value={form.karana}
              onChange={e => setForm(f => ({ ...f, karana: e.target.value }))}
              placeholder="e.g. Bava"
            />
          </div>
        </div>

        <div className="grid-3" style={{ marginTop: '14px' }}>
          <div className="form-group">
            <label className="form-label" htmlFor="panchang-sunrise">Sunrise (HH:mm)</label>
            <input
              id="panchang-sunrise"
              className="form-input"
              type="time"
              value={form.sunrise}
              onChange={e => setForm(f => ({ ...f, sunrise: e.target.value }))}
            />
          </div>
          <div className="form-group">
            <label className="form-label" htmlFor="panchang-sunset">Sunset (HH:mm)</label>
            <input
              id="panchang-sunset"
              className="form-input"
              type="time"
              value={form.sunset}
              onChange={e => setForm(f => ({ ...f, sunset: e.target.value }))}
            />
          </div>
          <div className="form-group">
            <label className="form-label" htmlFor="panchang-moonrise">Moonrise (HH:mm)</label>
            <input
              id="panchang-moonrise"
              className="form-input"
              type="time"
              value={form.moonrise}
              onChange={e => setForm(f => ({ ...f, moonrise: e.target.value }))}
            />
          </div>
        </div>

        <div className="grid-3" style={{ marginTop: '14px' }}>
          <div className="form-group">
            <label className="form-label" htmlFor="panchang-rahu">Rahu Kaal</label>
            <input
              id="panchang-rahu"
              className="form-input"
              value={form.rahuKaal}
              onChange={e => setForm(f => ({ ...f, rahuKaal: e.target.value }))}
              placeholder="e.g. 07:30 - 09:00"
            />
          </div>
          <div className="form-group">
            <label className="form-label" htmlFor="panchang-abhijit">Abhijit Muhurat</label>
            <input
              id="panchang-abhijit"
              className="form-input"
              value={form.abhijitMuhurat}
              onChange={e => setForm(f => ({ ...f, abhijitMuhurat: e.target.value }))}
              placeholder="e.g. 11:48 - 12:36"
            />
          </div>
          <div className="form-group">
            <label className="form-label" htmlFor="panchang-samvat">Vikram Samvat</label>
            <input
              id="panchang-samvat"
              className="form-input"
              value={form.vikramSamvat}
              onChange={e => setForm(f => ({ ...f, vikramSamvat: e.target.value }))}
              placeholder="e.g. 2083"
            />
          </div>
        </div>

        <div className="form-group" style={{ marginTop: '14px' }}>
          <label className="form-label" htmlFor="panchang-notes">Notes</label>
          <textarea
            id="panchang-notes"
            className="form-textarea"
            rows={3}
            value={form.notes}
            onChange={e => setForm(f => ({ ...f, notes: e.target.value }))}
            placeholder="Special observance or local calculation notes"
          />
        </div>

        <div style={{ marginTop: '16px' }}>
          <div className="toggle-wrap" onClick={() => setForm(f => ({ ...f, isActive: !f.isActive }))} role="presentation">
            <div className={`toggle ${form.isActive ? 'on' : ''}`} />
            <span className="toggle-label">{form.isActive ? 'Live' : 'Hidden'}</span>
          </div>
        </div>

        <div style={{ display: 'flex', gap: '10px', marginTop: '20px' }}>
          <button className="btn btn-primary" type="submit" disabled={saving}>
            {saving ? <><span className="spinner" /> Saving…</> : isEdit ? '💾 Save Changes' : '➕ Create Entry'}
          </button>
          <button className="btn btn-secondary" type="button" onClick={() => setEditingId(null)} disabled={saving}>
            Cancel
          </button>
        </div>
      </form>
    );
  }

  return (
    <div>
      <div className="toolbar">
        <span className="toolbar-count">
          {entries.length} entr{entries.length === 1 ? 'y' : 'ies'} · {liveCount} live
        </span>
        <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
          <input
            className="form-input"
            type="date"
            value={from}
            onChange={e => setFrom(e.target.value)}
            style={{ width: '150px' }}
            aria-label="From date"
          />
          <span style={{ color: 'var(--text-muted)' }}>→</span>
          <input
            className="form-input"
            type="date"
            value={to}
            onChange={e => setTo(e.target.value)}
            style={{ width: '150px' }}
            aria-label="To date"
          />
          <input
            className="form-input"
            type="text"
            value={locationFilter}
            onChange={e => setLocationFilter(e.target.value)}
            placeholder="Location key…"
            style={{ width: '150px' }}
            aria-label="Filter by location"
          />
          {(from || to || locationFilter) && (
            <button className="btn btn-secondary btn-sm" onClick={() => { setFrom(''); setTo(''); setLocationFilter(''); }}>
              Clear
            </button>
          )}
          <button className="btn btn-primary" onClick={openNew}>➕ Add Panchang</button>
        </div>
      </div>

      {loading ? (
        <div className="empty-state"><div className="spinner" style={{ margin: '0 auto' }} /></div>
      ) : entries.length === 0 ? (
        <div className="card">
          <div className="empty-state">
            <div className="empty-icon">🌙</div>
            <p className="empty-text">No Panchang entries stored yet — create the first entry.</p>
            <button className="btn btn-primary" style={{ marginTop: '16px' }} onClick={openNew}>
              ➕ Add Panchang
            </button>
          </div>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          {entries.map(row => (
            <div key={row.id} className="event-row">
              <div className="event-row-date">
                <span className="event-row-day">{row.panchang_date.slice(8, 10)}</span>
                <span className="event-row-month">{row.panchang_date.slice(5, 7)}</span>
                <span className="event-row-year">{row.panchang_date.slice(0, 4)}</span>
              </div>

              <div className="event-row-body">
                <div className="event-row-title">
                  {row.tithi}
                  {row.paksha && <span style={{ color: 'var(--text-muted)', fontWeight: 400 }}> · {row.paksha} Paksha</span>}
                </div>
                <div className="img-card-meta" style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginTop: '6px' }}>
                  <span className="badge badge-wallpaper">{row.location_key} ({row.timezone})</span>
                  <span className={`badge ${row.is_active ? 'badge-sponsor' : 'badge-darshan'}`}>
                    {row.is_active ? 'Live' : 'Hidden'}
                  </span>
                  {row.nakshatra && <span className="badge badge-event">Nakshatra: {row.nakshatra}</span>}
                  {row.yoga && <span className="badge badge-event">Yoga: {row.yoga}</span>}
                  {row.sunrise && <span className="badge badge-darshan">☀️ {row.sunrise}{row.sunset ? ` – ${row.sunset}` : ''}</span>}
                  {row.rahu_kaal && <span className="badge badge-darshan">Rahu Kaal: {row.rahu_kaal}</span>}
                </div>
                {row.notes && (
                  <p style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', marginTop: '6px' }}>
                    {row.notes}
                  </p>
                )}
              </div>

              <div className="page-row-actions">
                <button className="btn btn-primary btn-sm" onClick={() => openEdit(row)}>✏️ Edit</button>
                <button
                  className="btn btn-secondary btn-sm"
                  onClick={() => toggleActive(row)}
                  disabled={busyId === row.id}
                >
                  {row.is_active ? 'Hide' : 'Show'}
                </button>
                <button
                  className="btn btn-danger btn-sm"
                  onClick={() => handleDelete(row)}
                  disabled={busyId === row.id}
                >
                  🗑
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
