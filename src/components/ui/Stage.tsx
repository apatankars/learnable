import { useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { Icon } from './Icon';

export interface MapPadding {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

interface StageProps {
  // dock: a compact question under the map. sheet: something to read beside it.
  layout: 'dock' | 'sheet' | 'home';
  // Receives the area covered by the bar and panel, so the target can be
  // centred in the part of the map that is actually visible.
  map: (padding: MapPadding) => ReactNode;
  bar?: ReactNode;
  aside?: ReactNode;
  children?: ReactNode;
  mapStyle?: CSSProperties;
}

export function Stage({ layout, map, bar, aside, children, mapStyle }: StageProps) {
  const stageRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const [padding, setPadding] = useState<MapPadding>({ top: 0, right: 0, bottom: 0, left: 0 });

  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const measure = () => {
      const outer = stage.getBoundingClientRect();
      const barHeight = stage.querySelector('.bar')?.getBoundingClientRect().height ?? 0;
      const panel = panelRef.current?.getBoundingClientRect();
      const beside = Boolean(panel) && layout !== 'dock' && panel!.width < outer.width * 0.8;
      const next: MapPadding = {
        top: Math.round(barHeight + 12),
        right: 12,
        bottom: panel && !beside ? Math.round(outer.bottom - panel.top + 12) : 12,
        left: beside ? Math.round(panel!.right - outer.left + 12) : 12,
      };
      stage.style.setProperty('--panel-h', panel && !beside ? `${Math.round(outer.bottom - panel.top)}px` : '0px');
      setPadding((prev) => (
        prev.top === next.top && prev.bottom === next.bottom && prev.left === next.left ? prev : next
      ));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(stage);
    if (panelRef.current) observer.observe(panelRef.current);
    return () => observer.disconnect();
  }, [layout, bar !== undefined]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div ref={stageRef} className={`stage stage-${layout}`}>
      <div className="stage-map" style={mapStyle}>{map(padding)}</div>
      {bar}
      {aside && <aside className="stage-aside panel">{aside}</aside>}
      {children && <section ref={panelRef} className="stage-panel">{children}</section>}
    </div>
  );
}

export function Bar({ title, onBack, backLabel = 'Menu', progress, children }: {
  title: string;
  onBack: () => void;
  backLabel?: string;
  progress?: { done: number; total: number; label?: string };
  children?: ReactNode;
}) {
  const percent = progress?.total ? Math.min(100, (progress.done / progress.total) * 100) : 0;
  return (
    <header className="bar">
      <button type="button" className="btn btn-plain" onClick={onBack} aria-label={backLabel}>
        <Icon name="back" size={20} />
        <span className="btn-label">{backLabel}</span>
      </button>
      <h1 className="bar-title">{title}</h1>
      {progress && (
        <span className="bar-count">{progress.label ?? `${progress.done} of ${progress.total}`}</span>
      )}
      <span className="bar-gap" />
      {children}
      {progress && <div className="bar-progress"><i style={{ width: `${percent}%` }} /></div>}
    </header>
  );
}
