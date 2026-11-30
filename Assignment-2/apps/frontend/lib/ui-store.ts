import { create } from 'zustand';

interface UiState {
  navigationDrawerOpen: boolean;
  quickNavigationQuery: string;
  setNavigationDrawerOpen: (open: boolean) => void;
  setQuickNavigationQuery: (query: string) => void;
}

export const useUiStore = create<UiState>((set) => ({
  navigationDrawerOpen: false,
  quickNavigationQuery: '',
  setNavigationDrawerOpen: (navigationDrawerOpen) => set({ navigationDrawerOpen }),
  setQuickNavigationQuery: (quickNavigationQuery) => set({ quickNavigationQuery }),
}));
