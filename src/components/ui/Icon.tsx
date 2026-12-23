const PATHS = {
  back: 'M15 5l-7 7 7 7',
  pause: 'M8 5v14M16 5v14',
  play: 'M7 5l12 7-12 7z',
  submit: 'M4 12h15M13 6l6 6-6 6',
  trophy: 'M7 4h10v7a5 5 0 0 1-10 0zM7 6H3.5c0 3 1 5 3.8 5M17 6h3.500c0 3-1 5-3.800 5M12 16v4M8.500 20h7',
  person: 'M12 4.500a3.700 3.700 0 1 0 0 7.400 3.700 3.700 0 0 0 0-7.400M4.500 20c.6-3.700 3.600-5.500 7.500-5.500s6.900 1.800 7.500 5.500',
} as const;

export function Icon({ name, size = 22 }: { name: keyof typeof PATHS; size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  );
}
