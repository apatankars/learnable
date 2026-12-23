import type { CountryColorState } from '../types';

// The map borrows its logic from nautical charts: sea and land are kept quiet so
// that one loud colour, magenta, can mean exactly one thing — "this place".
export const MAP = {
  sea: '#bfdfe9',
  shoal: '#e3f2f3',
  land: '#f3e2ad',
  territory: '#e9deba',
  hover: '#e6c974',
  border: '#a08a4d',
  coast: '#4c6a75',
  graticule: '#a9d0dd',
  ink: '#12304a',
  target: '#d6006c',
  targetEdge: '#7d0040',
} as const;

export const STATE_FILL: Record<CountryColorState, string> = {
  default: MAP.land,
  current: MAP.target,
  teaching: MAP.target,
  neighbor: '#efbdd3',
  correct: '#5fae7b',
  skipped: '#e2a33a',
  wrong: '#b5562f',
};
