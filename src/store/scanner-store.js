import { create } from 'zustand';
import { storage } from '../lib/page-storage';
import { showToast } from '../lib/utils';

// What the browser's storage holds, so that only changed pages are written.
const stored = new Map();

export const useScannerStore = create((set, get) => ({
  pages: [],
  activePageId: null,
  zoom: 60,
  isProcessing: false,
  processingMessage: 'Processing...',
  batch: null, // while Scan All runs: { pageId, message, stopping }
  rightPanelOpen: true,
  activeTool: 'enhance',
  enhanceHistory: [],
  cropMode: false,
  cropPoints: null,
  paintHistory: [],
  brushColor: '#000000',
  brushSize: 10,
  paintMode: 'brush',
  cloneSource: null,

  dialog: { open: false, title: '', description: '', onConfirm: null, variant: 'default' },

  // Computed
  activePage: () => {
    const { pages, activePageId } = get();
    return pages.find((p) => p.id === activePageId) || null;
  },

  // Setters
  // Crop corners are kept in screen pixels, so they move along.
  setZoom: (fn) =>
    set((s) => {
      const zoom = typeof fn === 'function' ? fn(s.zoom) : fn, by = zoom / s.zoom;
      return { zoom, cropPoints: s.cropPoints && s.cropPoints.map((p) => ({ x: p.x * by, y: p.y * by })) };
    }),
  setActivePageId: (id) => set({ activePageId: id, cropMode: false, cropPoints: null, paintHistory: [], enhanceHistory: [], cloneSource: null }),
  setProcessing: (isProcessing, msg) => set({ isProcessing, ...(msg ? { processingMessage: msg } : {}) }),
  setActiveTool: (tool) => {
    set((s) => ({
      activeTool: tool,
      cropMode: tool === 'edit' ? s.cropMode : false,
      cropPoints: tool === 'edit' ? s.cropPoints : null,
      rightPanelOpen: true,
    }));
  },
  // Keeps what a step can change: the size too, so undoing a crop restores it.
  pushEnhanceHistory: ({ src, width, height, scanned = false }) =>
    set((s) => ({ enhanceHistory: [...s.enhanceHistory.slice(-19), { src, width, height, scanned }] })),
  popEnhanceHistory: () =>
    set((s) => ({ enhanceHistory: s.enhanceHistory.slice(0, -1) })),
  setCropMode: (v) => set({ cropMode: v, ...(v ? {} : { cropPoints: null }) }),
  setCropPoints: (fn) => set((s) => ({ cropPoints: typeof fn === 'function' ? fn(s.cropPoints) : fn })),
  setBrushColor: (c) => set({ brushColor: c }),
  setBrushSize: (s) => set({ brushSize: s }),
  setPaintMode: (m) => set({ paintMode: m }),
  setCloneSource: (p) => set({ cloneSource: p }),
  setRightPanelOpen: (v) => set({ rightPanelOpen: v }),
  setDialog: (d) => set({ dialog: d }),
  pushPaintHistory: (entry) =>
    set((s) => ({
      paintHistory: s.paintHistory.length >= 10
        ? [...s.paintHistory.slice(1), entry]
        : [...s.paintHistory, entry],
    })),
  popPaintHistory: () =>
    set((s) => ({ paintHistory: s.paintHistory.slice(0, -1) })),

  // Page mutations
  addPage: (page) =>
    set((s) => ({
      pages: [...s.pages, page],
      activePageId: s.activePageId || page.id,
    })),

  updatePage: (id, changes) =>
    set((s) => ({
      pages: s.pages.map((p) => (p.id === id ? { ...p, ...changes } : p)),
    })),

  // Puts a scan in place of the page it was made from; false if that page was
  // changed or deleted meanwhile, as then it is left alone.
  finishScan: (page, { src, width, height }) => {
    const { pages, activePageId, pushEnhanceHistory, updatePage } = get();
    if (pages.find((p) => p.id === page.id)?.src !== page.src) return false;
    if (page.id === activePageId) pushEnhanceHistory(page);
    updatePage(page.id, { src, width, height, scanned: true });
    return true;
  },

  deletePage: async (id) => {
    const { pages, activePageId } = get();
    await storage.deletePage(id);
    const newPages = pages.filter((p) => p.id !== id);
    set({
      pages: newPages,
      activePageId: activePageId === id ? (newPages[0]?.id || null) : activePageId,
    });
    showToast('Page deleted');
  },

  deleteAllPages: async () => {
    await storage.clearAll();
    set({ pages: [], activePageId: null, cropMode: false, cropPoints: null, paintHistory: [] });
    showToast('All pages deleted');
  },

  // Persistence
  loadFromDB: async () => {
    try {
      const saved = await storage.getAllPages();
      if (saved.length > 0) {
        saved.sort((a, b) => (a.order || 0) - (b.order || 0));
        set({ pages: saved, activePageId: saved[0].id });
        showToast(`Restored ${saved.length} page(s)`);
      }
    } catch (err) {
      console.error('Failed to load pages:', err);
    }
  },

  saveToDB: async () => {
    const { pages } = get();
    try {
      for (let i = 0; i < pages.length; i++) {
        const last = stored.get(pages[i].id);
        if (last?.page === pages[i] && last.order === i) continue;
        await storage.savePage({ ...pages[i], order: i });
        stored.set(pages[i].id, { page: pages[i], order: i });
      }
    } catch (err) {
      console.error('Failed to save:', err);
    }
  },
}));
