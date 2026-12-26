import { create } from 'zustand';
import { api, setToken, type User } from '../lib/api';

type AuthState = {
  user: User | null;
  loading: boolean;
  ownerStatus: { ownerUsername: string; claimed: boolean; pendingSetup: boolean } | null;
  init: () => Promise<void>;
  login: (username: string, password: string) => Promise<void>;
  register: (data: { username: string; password: string; email?: string; displayName?: string }) => Promise<void>;
  claimOwner: (data: { token: string; password: string; email?: string; displayName?: string }) => Promise<void>;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
  can: (permission: string) => boolean;
};

export const useAuth = create<AuthState>((set, get) => ({
  user: null,
  loading: true,
  ownerStatus: null,
  init: async () => {
    try {
      const data = await api.get<{ user: User | null; owner: any }>('/api/auth/me');
      set({ user: data.user, ownerStatus: data.owner, loading: false });
    } catch {
      set({ user: null, loading: false });
    }
  },
  login: async (username, password) => {
    const data = await api.post<{ user: User; token?: string }>('/api/auth/login', { username, password });
    if (data.token) setToken(data.token);
    set({ user: data.user });
    get().refresh();
  },
  register: async (payload) => {
    // Drop blank optional fields: sending `displayName: ''` used to be rejected by the API.
    const body = Object.fromEntries(
      Object.entries(payload).filter(([, value]) => typeof value !== 'string' || value.trim() !== ''),
    );
    const data = await api.post<{ user: User; token?: string }>('/api/auth/register', body);
    if (data.token) setToken(data.token);
    set({ user: data.user });
  },
  claimOwner: async (payload) => {
    const data = await api.post<{ user: User; token?: string }>('/api/auth/owner/claim', payload);
    if (data.token) setToken(data.token);
    set({ user: data.user });
    await get().init();
  },
  logout: async () => {
    try {
      await api.post('/api/auth/logout');
    } finally {
      setToken(null);
      set({ user: null });
    }
  },
  refresh: async () => {
    try {
      const data = await api.get<{ user: User | null; owner: any }>('/api/auth/me');
      set({ user: data.user, ownerStatus: data.owner });
    } catch {
      /* ignore */
    }
  },
  can: (permission: string) => {
    const user = get().user;
    if (!user) return false;
    return user.permissions.includes('*') || user.permissions.includes(permission as any);
  },
}));
