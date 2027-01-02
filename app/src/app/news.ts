/** news.ts: a small dot for returning visitors when there is something new to read. The list itself is a page, see scripts/pages.mjs. */
import { create } from 'zustand';
import { VERSION } from '../engine/version';
import { NEWS } from './report';

const KEY = 'apexslice.news', now = VERSION.split('.').slice(0, 2).join('.');
/** Newcomers have nothing to catch up on: only those who were here with an earlier version get the dot. */
const unseen = ((): boolean => { try { const was = localStorage.getItem(KEY); if (was === now) return false; if (!was && !localStorage.getItem('apexslice.welcomed')) { localStorage.setItem(KEY, now); return false; } return true; } catch { return false; } })();
export const useNews = create<{ fresh: boolean; see: () => void }>()((set) => ({ fresh: unseen, see: () => { try { localStorage.setItem(KEY, now); } catch { /* it shows again next time */ } set({ fresh: false }); window.open(NEWS, '_blank', 'noopener'); } }));
