"use client";

import { useState, useEffect, FormEvent } from 'react';
import { useToast } from '@/context/ToastContext';
import { uploadKey } from '@/lib/uploadKey';

interface Wallpaper {
  id: string;
  name: string;
  title?: string | null;
  category_name?: string | null;
  thumbnail_url: string;
  original_url: string;
}

export default function WallpaperManager() {
  const [wallpapers, setWallpapers] = useState<Wallpaper[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  const { showToast } = useToast();

  const [isEditing, setIsEditing] = useState(false);
  const [currentWallpaper, setCurrentWallpaper] = useState<Wallpaper | null>(null);
  const [editName, setEditName] = useState('');
  const [editTitle, setEditTitle] = useState('');

  const fetchWallpapers = async () => {
    setIsLoading(true);
    try {
      const token = localStorage.getItem('authToken');
      const res = await fetch('/api/admin/wallpapers?content_type=wallpaper', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new Error('Failed to fetch wallpapers');
      const data = await res.json();
      setWallpapers(data.items ?? []);
    } catch (err: unknown) {
      if (err instanceof Error) setError(err.message);
      else setError('An unknown error occurred');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchWallpapers();
  }, []);

  const handleEditClick = (wallpaper: Wallpaper) => {
    setCurrentWallpaper(wallpaper);
    setEditName(wallpaper.name);
    setEditTitle(wallpaper.title ?? '');
    setIsEditing(true);
  };

  const handleCloseModal = () => {
    setIsEditing(false);
    setCurrentWallpaper(null);
  };

  const handleDelete = async (wallpaperId: string) => {
    if (!confirm('Are you sure you want to delete this wallpaper?')) return;
    try {
      const token = localStorage.getItem('authToken');
      const res = await fetch(`/api/admin/wallpapers?id=${wallpaperId}&confirm=${wallpaperId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error(data?.message || 'Failed to delete wallpaper');
      }
      fetchWallpapers();
      showToast('Wallpaper deleted successfully', 'success');
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'An unknown error occurred';
      showToast(`Error: ${message}`, 'error');
    }
  };

  const handleUpload = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const rawData = new FormData(form);
    const file = rawData.get('image');
    if (!(file instanceof File) || file.size === 0) {
      showToast('Select an image file.', 'error');
      return;
    }

    const fd = new FormData();
    fd.append('image_0', file);
    fd.append('name', String(rawData.get('name') ?? '').trim());
    const titleVal = String(rawData.get('title') ?? '').trim();
    if (titleVal) fd.append('title', titleVal);
    fd.append('content_type', 'wallpaper');
    fd.append('is_sponsor', 'false');

    try {
      const token = localStorage.getItem('authToken');
      const res = await fetch('/api/admin/wallpapers', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Idempotency-Key': uploadKey(file, fd) },
        body: fd,
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error(data?.message || 'Upload failed');
      }
      form.reset();
      fetchWallpapers();
      showToast('Wallpaper uploaded successfully', 'success');
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'An unknown error occurred';
      showToast(`Error: ${message}`, 'error');
    }
  };

  const handleUpdate = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!currentWallpaper) return;
    try {
      const token = localStorage.getItem('authToken');
      const res = await fetch('/api/admin/wallpapers', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          id: currentWallpaper.id,
          name: editName.trim(),
          title: editTitle.trim() || null,
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error(data?.message || 'Update failed');
      }
      handleCloseModal();
      fetchWallpapers();
      showToast('Wallpaper updated successfully', 'success');
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'An unknown error occurred';
      showToast(`Error: ${message}`, 'error');
    }
  };

  if (isLoading) return <p>Loading wallpapers...</p>;
  if (error) return <p className="text-red-500">Error: {error}</p>;

  return (
    <>
      {isEditing && currentWallpaper && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex justify-center items-center z-50">
          <div className="bg-white p-8 rounded-lg shadow-xl w-full max-w-md">
            <h2 className="text-2xl font-bold mb-4">Edit Wallpaper</h2>
            <form onSubmit={handleUpdate} className="space-y-4">
              <div>
                <label htmlFor="edit-name" className="block text-sm font-medium">Name</label>
                <input type="text" id="edit-name" value={editName} onChange={e => setEditName(e.target.value)} required className="mt-1 block w-full border border-gray-300 rounded-md shadow-sm p-2" />
              </div>
              <div>
                <label htmlFor="edit-title" className="block text-sm font-medium">Title</label>
                <input type="text" id="edit-title" value={editTitle} onChange={e => setEditTitle(e.target.value)} className="mt-1 block w-full border border-gray-300 rounded-md shadow-sm p-2" />
              </div>
              <div className="flex justify-end space-x-4">
                <button type="button" onClick={handleCloseModal} className="px-4 py-2 bg-gray-300 rounded-md hover:bg-gray-400">Cancel</button>
                <button type="submit" className="px-4 py-2 bg-indigo-600 text-white rounded-md hover:bg-indigo-700">Save Changes</button>
              </div>
            </form>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
        <div className="lg:col-span-1 p-6 bg-white rounded-lg shadow-md h-fit">
          <h2 className="text-2xl font-bold mb-4">Upload New Wallpaper</h2>
          <form onSubmit={handleUpload} className="space-y-4">
            <div>
              <label htmlFor="name" className="block text-sm font-medium">Name</label>
              <input type="text" name="name" id="name" required className="mt-1 block w-full border border-gray-300 rounded-md shadow-sm p-2" />
            </div>
            <div>
              <label htmlFor="title" className="block text-sm font-medium">Title (optional)</label>
              <input type="text" name="title" id="title" className="mt-1 block w-full border border-gray-300 rounded-md shadow-sm p-2" />
            </div>
            <div>
              <label htmlFor="image" className="block text-sm font-medium">Image</label>
              <input type="file" name="image" id="image" required accept="image/*" className="mt-1 block w-full text-sm" />
            </div>
            <button type="submit" className="w-full bg-blue-600 text-white py-2 rounded-md hover:bg-blue-700">Upload</button>
          </form>
        </div>

        <div className="lg:col-span-2">
          <h2 className="text-2xl font-bold mb-4">Existing Wallpapers</h2>
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
            {wallpapers.map(wallpaper => (
              <div key={wallpaper.id} className="relative group bg-gray-200 rounded-lg overflow-hidden">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={wallpaper.thumbnail_url} alt={wallpaper.name} className="w-full h-48 object-cover" />
                <div className="absolute bottom-0 left-0 right-0 p-2 bg-black bg-opacity-50 text-white">
                  <p className="text-sm font-semibold truncate">{wallpaper.title || wallpaper.name}</p>
                  {wallpaper.category_name && <p className="text-xs">{wallpaper.category_name}</p>}
                </div>
                <div className="absolute top-2 right-2 flex flex-col space-y-2 opacity-0 group-hover:opacity-100 transition-opacity">
                  <button onClick={() => handleEditClick(wallpaper)} className="bg-blue-600 text-white rounded-full p-2 text-xs">Edit</button>
                  <button onClick={() => handleDelete(wallpaper.id)} className="bg-red-600 text-white rounded-full p-2 text-xs">X</button>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </>
  );
}
