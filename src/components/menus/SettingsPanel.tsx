import type { ReactNode } from 'react';
import type { AnswerFormat, GameSettings, Topic } from '../../types';
import { getRegions } from '../../lib/dataset';
import { Segmented } from '../ui/Segmented';

interface SettingsPanelProps {
  settings: GameSettings;
  onChange: (s: GameSettings) => void;
}

function Group({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <div>
      <h3 className="mb-2 text-lg">{title}</h3>
      {children}
      {note && <p className="mt-1.5 text-[15px] muted">{note}</p>}
    </div>
  );
}

export function SettingsPanel({ settings, onChange }: SettingsPanelProps) {
  const update = (patch: Partial<GameSettings>) => onChange({ ...settings, ...patch });
  const topic: Topic = settings.topic ?? 'world';
  const isUs = topic === 'us-states';
  const { mode, regionFilter } = settings;

  const time = settings.noTimeLimit ? 'none' : settings.timeLimitSeconds === 60 ? 'blitz' : 'standard';
  const formats: { id: AnswerFormat | 'mixed'; label: string }[] = [
    { id: 'typed', label: 'Type it' },
    { id: 'locate', label: 'Find it' },
    ...(isUs ? [] : [{ id: 'flag' as const, label: 'Flags' }]),
    { id: 'mixed', label: 'Mixed' },
  ];
  const picksPrompts = mode === 'practice' || mode === 'learn' || mode === 'versus';

  return (
    <div className="flex flex-col gap-5">
      {mode !== 'review' && (
        <Group title="Time">
          <Segmented
            label="Time"
            options={[{ id: 'blitz', label: '1 minute' }, { id: 'standard', label: '5 minutes' }, { id: 'none', label: 'No limit' }]}
            value={time}
            onChange={(id) => update({ timeLimitSeconds: id === 'blitz' ? 60 : 300, noTimeLimit: id === 'none' })}
          />
        </Group>
      )}

      {/* Not for versus (no locate there) or learn (its tests are typed). */}
      {mode !== 'versus' && mode !== 'learn' && (
        <Group title="Answer by" note={settings.answerFormats && settings.answerFormats !== 'typed' ? 'Capitals are always typed.' : undefined}>
          <Segmented label="Answer by" options={formats} value={settings.answerFormats ?? 'typed'} onChange={(id) => update({ answerFormats: id })} />
        </Group>
      )}

      {picksPrompts && (
        <Group title="Ask about">
          <Segmented
            label="Ask about"
            options={[{ id: 'both', label: 'Both' }, { id: 'country', label: isUs ? 'States' : 'Countries' }, { id: 'capital', label: 'Capitals' }]}
            value={(mode === 'versus' ? settings.versusPrompts : settings.practicePrompts) ?? 'both'}
            onChange={(id) => update(mode === 'versus' ? { versusPrompts: id } : { practicePrompts: id })}
          />
        </Group>
      )}

      <Group title="Regions">
        <div className="flex flex-wrap gap-2">
          <button type="button" className="chip" aria-pressed={regionFilter.length === 0} onClick={() => update({ regionFilter: [] })}>All</button>
          {getRegions(topic).map((r) => (
            <button
              key={r}
              type="button"
              className="chip"
              aria-pressed={regionFilter.includes(r)}
              onClick={() => update({ regionFilter: regionFilter.includes(r) ? regionFilter.filter((x) => x !== r) : [...regionFilter, r] })}
            >
              {r}
            </button>
          ))}
        </div>
      </Group>
    </div>
  );
}
