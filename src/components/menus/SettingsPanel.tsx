import type { ReactNode } from 'react';
import type { GameSettings, QuizFormat, Topic } from '../../types';
import { getRegions } from '../../lib/dataset';
import { isStudyMode } from '../../lib/studySession';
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
  const formats: { id: QuizFormat; label: string }[] = [
    { id: 'typed', label: 'Type it' },
    { id: 'locate', label: 'Find it' },
    ...(isUs ? [] : [{ id: 'flag' as const, label: 'Flags' }]),
    { id: 'mixed', label: 'Mixed' },
  ];
  const isStudy = isStudyMode(mode);
  const picksPrompts = isStudy || mode === 'versus';

  return (
    <div className="flex flex-col gap-5">
      {isStudy && mode !== 'practice' && (
        <Group title="Places per session">
          <Segmented
            label="Places per session"
            options={[{ id: '10', label: '10' }, { id: '20', label: '20' }, { id: '40', label: '40' }]}
            value={String(settings.studySize ?? 20) as '10' | '20' | '40'}
            onChange={(id) => update({ studySize: Number(id) as 10 | 20 | 40 })}
          />
        </Group>
      )}

      {mode === 'daily' && (
        <Group title="New places" note="New places wait while you have a lot to catch up on.">
          <Segmented
            label="New places"
            options={[{ id: 'none', label: 'None' }, { id: 'some', label: 'Some' }, { id: 'lots', label: 'Lots' }]}
            value={settings.studyNew ?? 'some'}
            onChange={(id) => update({ studyNew: id })}
          />
        </Group>
      )}

      {isStudy && (
        <Group title="Answer by" note="Mixed also asks you to find places on the map and match capitals back to them, which sticks better.">
          <Segmented
            label="Answer by"
            options={[{ id: 'mixed', label: 'Mixed' }, { id: 'typed', label: 'Typing only' }]}
            value={settings.studyFormats ?? 'mixed'}
            onChange={(id) => update({ studyFormats: id })}
          />
        </Group>
      )}

      {!isStudy && (
        <Group title="Time">
          <Segmented
            label="Time"
            options={[{ id: 'blitz', label: '1 minute' }, { id: 'standard', label: '5 minutes' }, { id: 'none', label: 'No limit' }]}
            value={time}
            onChange={(id) => update({ timeLimitSeconds: id === 'blitz' ? 60 : 300, noTimeLimit: id === 'none' })}
          />
        </Group>
      )}

      {/* Versus has no way to click the map. */}
      {mode !== 'versus' && !isStudy && (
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
