/* eslint-disable @next/next/no-img-element -- CMS previews use local blob URLs and uploaded CDN asset URLs without an image proxy. */
"use client";
import { useState, useEffect, useCallback } from 'react';
import { adminFetch } from './EditorialWorkbench';
import { DAILY_VERSE_THEMES } from '@/lib/dailyVerses';
import { useToast } from '@/context/ToastContext';

type Row = Record<string, unknown>;

const emptyStory = (): Row => ({
  title: '',
  title_hi: null,
  summary: null,
  summary_hi: null,
  story_body: null,
  story_body_hi: null,
  themes: [],
  deities: [],
  scripture_references: [],
  is_story: true,
  is_active: false,
  published_on: null,
  cover_url: null,
});

function arrayToInput(value: unknown): string {
  return Array.isArray(value) ? value.map(String).join(', ') : '';
}

function inputToArray(value: string): string[] {
  return value.split(',').map(s => s.trim()).filter(Boolean);
}

export function StoryEditor() {
  const { showToast } = useToast();
  const [books, setBooks] = useState<Row[]>([]);
  const [book, setBook] = useState<Row | null>(null);
  const [creating, setCreating] = useState(false);

  const [themesText, setThemesText] = useState('');
  const [deitiesText, setDeitiesText] = useState('');
  const [refsText, setRefsText] = useState('');

  const [coverFile, setCoverFile] = useState<File | null>(null);
  const [coverPreview, setCoverPreview] = useState<string | null>(null);
  const [removeCover, setRemoveCover] = useState(false);

  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');

  const syncListTexts = (row: Row | null) => {
    setThemesText(arrayToInput(row?.themes));
    setDeitiesText(arrayToInput(row?.deities));
    setRefsText(arrayToInput(row?.scripture_references));
  };

  const resetCoverSelection = () => {
    if (coverPreview) URL.revokeObjectURL(coverPreview);
    setCoverFile(null);
    setCoverPreview(null);
    setRemoveCover(false);
  };

  const loadBooks = useCallback(async () => {
    try {
      const data = await adminFetch('/api/admin/stories');
      setBooks((data?.items as Row[]) ?? []);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => {
    void loadBooks();
  }, [loadBooks]);

  const selectBook = (id: string) => {
    resetCoverSelection();
    setCreating(false);
    setMessage('');
    const found = books.find(b => b.id === id) ?? null;
    setBook(found);
    syncListTexts(found);
  };

  const startNewStory = () => {
    resetCoverSelection();
    setCreating(true);
    setMessage('');
    const fresh = emptyStory();
    setBook(fresh);
    syncListTexts(fresh);
  };

  const handleCoverPick = (file: File | null) => {
    if (coverPreview) URL.revokeObjectURL(coverPreview);
    setCoverFile(file);
    setCoverPreview(file ? URL.createObjectURL(file) : null);
    if (file) setRemoveCover(false);
  };

  const save = async () => {
    if (!book) return;
    if (creating && !String(book.title ?? '').trim()) {
      showToast('Story title is required.', 'error');
      return;
    }

    setSaving(true);
    setMessage('');
    try {
      const fd = new FormData();
      if (!creating && book.id) {
        fd.append('id', String(book.id));
        if (book.revision !== undefined && book.revision !== null) {
          fd.append('expected_revision', String(book.revision));
        }
      }
      if (book.title !== undefined && book.title !== null) {
        fd.append('title', String(book.title).trim());
      }
      for (const field of ['title_hi', 'summary', 'summary_hi', 'story_body', 'story_body_hi'] as const) {
        const val = book[field];
        fd.append(field, val == null ? '' : String(val));
      }
      fd.append('published_on', book.published_on ? String(book.published_on).slice(0, 10) : '');
      fd.append('themes', JSON.stringify(inputToArray(themesText)));
      fd.append('deities', JSON.stringify(inputToArray(deitiesText)));
      fd.append('scripture_references', JSON.stringify(inputToArray(refsText)));
      fd.append('is_story', String(Boolean(book.is_story)));
      fd.append('is_active', String(Boolean(book.is_active)));

      if (coverFile) fd.append('cover', coverFile);
      if (removeCover && !coverFile) fd.append('remove_cover', 'true');

      const saved = await adminFetch('/api/admin/stories', {
        method: creating ? 'POST' : 'PUT',
        body: fd,
      }) as Row;

      resetCoverSelection();
      setCreating(false);
      setBook(saved);
      syncListTexts(saved);
      setBooks(prev => {
        const exists = prev.some(b => b.id === saved.id);
        return exists ? prev.map(b => (b.id === saved.id ? saved : b)) : [saved, ...prev];
      });
      const msg = 'Story saved.';
      setMessage(msg);
      showToast(msg);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setMessage(msg);
      showToast(msg, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!book?.id) return;
    if (!confirm(`Delete story "${String(book.title)}"?`)) return;
    setSaving(true);
    try {
      await adminFetch(`/api/admin/stories?id=${String(book.id)}&confirm=${String(book.id)}`, {
        method: 'DELETE',
      });
      resetCoverSelection();
      setBooks(prev => prev.filter(b => b.id !== book.id));
      setBook(null);
      syncListTexts(null);
      showToast('Story deleted.');
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setMessage(msg);
      showToast(msg, 'error');
    } finally {
      setSaving(false);
    }
  };

  const activeCover = removeCover ? null : (coverPreview ?? (typeof book?.cover_url === 'string' ? book.cover_url : null));

  return (
    <div style={{ display: 'grid', gap: '16px' }}>
      <p>
        Create feed stories or curate existing books. Cover artwork uploads directly to the CDN
        <code> stories </code> folder.
      </p>

      <div className="toolbar">
        <select
          aria-label="Choose book"
          className="form-select"
          style={{ maxWidth: '420px' }}
          value={creating ? '' : String(book?.id ?? '')}
          onChange={e => selectBook(e.target.value)}
        >
          <option value="">Choose an existing book / story</option>
          {books.map(b => (
            <option key={String(b.id)} value={String(b.id)}>
              {String(b.title)} {b.is_story ? '📖' : ''} {b.is_active ? '(Live)' : '(Draft)'}
            </option>
          ))}
        </select>
        <button type="button" className="btn btn-primary" onClick={startNewStory}>
          ➕ New Story
        </button>
      </div>

      {!books.length && !creating && <p>No books or stories yet. Click &ldquo;New Story&rdquo; or &ldquo;Add New Book&rdquo;.</p>}

      {book && (
        <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: '14px', maxWidth: '800px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
            <h3 className="card-title" style={{ marginBottom: 0 }}>
              {creating ? 'New Story' : String(book.title ?? 'Edit Story')}
            </h3>
            <div style={{ display: 'flex', gap: '16px', alignItems: 'center' }}>
              <label style={{ display: 'flex', gap: '6px', alignItems: 'center', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={Boolean(book.is_story)}
                  onChange={e => setBook({ ...book, is_story: e.target.checked })}
                />
                Include in Katha feed
              </label>
              <label style={{ display: 'flex', gap: '6px', alignItems: 'center', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={Boolean(book.is_active)}
                  onChange={e => setBook({ ...book, is_active: e.target.checked })}
                />
                Live in app
              </label>
            </div>
          </div>

          <label className="form-group">
            <span className="form-label">Title *</span>
            <input
              className="form-input"
              value={String(book.title ?? '')}
              onChange={e => setBook({ ...book, title: e.target.value })}
              maxLength={255}
              placeholder="e.g. Gajendra Moksha"
            />
          </label>

          <div className="form-group">
            <span className="form-label">Cover image (CDN folder: stories)</span>
            <div
              className="drop-zone"
              style={{ padding: '20px' }}
              onClick={() => document.getElementById('story-cover-input')?.click()}
            >
              {activeCover ? (
                <img
                  src={activeCover}
                  alt="Story cover"
                  style={{ maxHeight: '180px', maxWidth: '100%', objectFit: 'contain', borderRadius: 'var(--radius-sm)' }}
                />
              ) : (
                <>
                  <div className="drop-zone-icon">🖼️</div>
                  <div className="drop-zone-text">Click to upload a story cover image</div>
                  <div className="drop-zone-hint">JPEG, PNG, WebP, GIF, or AVIF</div>
                </>
              )}
            </div>
            <input
              id="story-cover-input"
              type="file"
              accept="image/*"
              hidden
              onChange={e => handleCoverPick(e.target.files?.[0] ?? null)}
            />
            {activeCover && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                style={{ marginTop: '8px', alignSelf: 'flex-start' }}
                onClick={() => {
                  handleCoverPick(null);
                  if (book.cover_url) setRemoveCover(true);
                }}
              >
                ✕ Remove cover
              </button>
            )}
          </div>

          {(['title_hi', 'summary', 'summary_hi', 'story_body', 'story_body_hi'] as const).map(field => (
            <label className="form-group" key={field}>
              <span className="form-label">
                {{
                  title_hi: 'Hindi title',
                  summary: 'English summary',
                  summary_hi: 'Hindi summary',
                  story_body: 'English narrative',
                  story_body_hi: 'Hindi narrative',
                }[field]}
              </span>
              <textarea
                className="form-textarea"
                rows={field.startsWith('story_body') ? 8 : 2}
                value={String(book[field] ?? '')}
                onChange={e => setBook({ ...book, [field]: e.target.value || null })}
              />
            </label>
          ))}

          <label className="form-group">
            <span className="form-label">Themes (comma-separated)</span>
            <input
              className="form-input"
              value={themesText}
              onChange={e => setThemesText(e.target.value)}
              placeholder="e.g. Trust, Bhakti"
            />
            <small style={{ color: 'var(--text-muted)' }}>Supported themes: {DAILY_VERSE_THEMES.join(', ')}</small>
          </label>

          <label className="form-group">
            <span className="form-label">Deities (comma-separated)</span>
            <input
              className="form-input"
              value={deitiesText}
              onChange={e => setDeitiesText(e.target.value)}
              placeholder="e.g. Krishna, Narasimha"
            />
          </label>

          <label className="form-group">
            <span className="form-label">Scripture references (comma-separated)</span>
            <input
              className="form-input"
              value={refsText}
              onChange={e => setRefsText(e.target.value)}
              placeholder="e.g. SB 8.2, BG 18.66"
            />
          </label>

          <label className="form-group" style={{ maxWidth: '240px' }}>
            <span className="form-label">Publication date</span>
            <input
              className="form-input"
              type="date"
              value={String(book.published_on ?? '').slice(0, 10)}
              onChange={e => setBook({ ...book, published_on: e.target.value || null })}
            />
          </label>

          <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
            <button className="btn btn-primary" disabled={saving} onClick={() => void save()}>
              {saving ? 'Saving…' : creating ? '➕ Create Story' : '💾 Save Story'}
            </button>
            {!creating && Boolean(book.id) && (
              <button className="btn btn-danger" disabled={saving} onClick={() => void handleDelete()}>
                🗑 Delete Story
              </button>
            )}
          </div>
        </div>
      )}

      {message && <p role="status">{message}</p>}
    </div>
  );
}

const newQuote = () => ({
  kind: 'original_reflection',
  text: '',
  locale: 'en',
  attribution: 'Bhagwan Bharose editorial team',
  reference: null,
  verse_id: null,
  theme: DAILY_VERSE_THEMES[0],
  display_date: null,
  lock_screen_eligible: true,
} as Row);

export function QuoteEditor() {
  const [items, setItems] = useState<Row[]>([]);
  const [quote, setQuote] = useState<Row>(newQuote);
  const [message, setMessage] = useState('');
  const load = () => adminFetch('/api/admin/quotes').then(data => setItems((data?.items as Row[]) ?? []));
  useEffect(() => {
    load().catch(e => setMessage(e instanceof Error ? e.message : String(e)));
  }, []);
  const save = async () => {
    try {
      const data = await adminFetch('/api/admin/quotes', {
        method: quote.id ? 'PUT' : 'POST',
        body: JSON.stringify({ ...quote, expected_revision: quote.revision }),
      });
      if (data) setQuote(data);
      await load();
      setMessage('Quote saved as editorial content. Review its source in Publishing before making it available.');
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <div className="editorial-grid">
      <div className="card">
        <button className="btn btn-secondary" onClick={() => setQuote(newQuote())}>New quote / reflection</button>
        {items.map(row => (
          <button className="editorial-row" key={String(row.id)} onClick={() => setQuote(row)}>
            {String(row.text)}<small>{String(row.locale)} · {String(row.publication_state)}</small>
          </button>
        ))}
      </div>
      <div className="card">
        <label className="form-group">Content kind
          <select className="form-select" value={String(quote.kind)} onChange={e => setQuote({ ...quote, kind: e.target.value })}>
            {['original_reflection', 'exact_quote', 'translated_scripture'].map(k => <option key={k}>{k}</option>)}
          </select>
        </label>
        {['text', 'locale', 'attribution', 'reference', 'verse_id'].map(field => (
          <label className="form-group" key={field}>
            <span className="form-label">{field === 'verse_id' ? 'Linked scripture verse UUID (required for scripture translation)' : field}</span>
            <textarea className="form-textarea" rows={field === 'text' ? 5 : 1} value={String(quote[field] ?? '')} onChange={e => setQuote({ ...quote, [field]: e.target.value || null })} />
          </label>
        ))}
        <label className="form-group">Theme
          <select className="form-select" value={String(quote.theme)} onChange={e => setQuote({ ...quote, theme: e.target.value })}>
            {DAILY_VERSE_THEMES.map(t => <option key={t}>{t}</option>)}
          </select>
        </label>
        <label className="form-group">Optional scheduled day
          <input className="form-input" type="date" value={String(quote.display_date ?? '').slice(0, 10)} onChange={e => setQuote({ ...quote, display_date: e.target.value || null })} />
        </label>
        <label>
          <input type="checkbox" checked={Boolean(quote.lock_screen_eligible)} onChange={e => setQuote({ ...quote, lock_screen_eligible: e.target.checked })} /> Eligible for lock-screen selection
        </label>
        <p>The Android user controls whether quotes are shown.</p>
        <button className="btn btn-primary" onClick={() => void save()}>Save draft / edit</button>
        {message && <p role="status">{message}</p>}
      </div>
    </div>
  );
}

export function ContributionEditor() {
  const [items, setItems] = useState<Row[]>([]);
  const [draft, setDraft] = useState<Row>({ content_type: 'verse', title: '', body: '', locale: 'en', source_url: null });
  const [message, setMessage] = useState('');
  const load = () => adminFetch('/api/admin/contributions').then(data => setItems((data?.items as Row[]) ?? []));
  useEffect(() => {
    load().catch(e => setMessage(e instanceof Error ? e.message : String(e)));
  }, []);
  const save = async (submit = false) => {
    try {
      const saved = await adminFetch('/api/admin/contributions', { method: 'POST', body: JSON.stringify(draft) }) as Row;
      if (submit) await adminFetch('/api/admin/contributions', { method: 'PUT', body: JSON.stringify({ id: saved.id }) });
      setDraft({ ...draft, id: saved.id });
      await load();
      setMessage(submit ? 'Submitted for editorial review.' : 'Draft saved.');
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <div className="editorial-grid">
      <div className="card">
        <h3>Contributions</h3>
        <p>Contributions are drafts for an editor to assess. They cannot publish or delete shared content.</p>
        {items.map(row => (
          <button className="editorial-row" key={String(row.id)} onClick={() => setDraft(row)}>
            {String(row.title)}<small>{String(row.state)}</small>
          </button>
        ))}
      </div>
      <div className="card">
        <select aria-label="Contribution type" className="form-select" value={String(draft.content_type)} onChange={e => setDraft({ ...draft, content_type: e.target.value })}>
          {['verse', 'story', 'quote', 'event', 'media'].map(t => <option key={t}>{t}</option>)}
        </select>
        {['title', 'locale', 'source_url', 'body'].map(f => (
          <label className="form-group" key={f}>{f}
            <textarea className="form-textarea" rows={f === 'body' ? 10 : 1} value={String(draft[f] ?? '')} onChange={e => setDraft({ ...draft, [f]: e.target.value || null })} />
          </label>
        ))}
        <div className="toolbar">
          <button className="btn btn-primary" onClick={() => void save()}>Save draft</button>
          <button className="btn btn-secondary" onClick={() => void save(true)}>Submit for review</button>
        </div>
        {message && <p role="status">{message}</p>}
      </div>
    </div>
  );
}
