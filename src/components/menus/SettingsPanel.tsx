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

export function RegionPicker({ settings, onChange }: SettingsPanelProps) {
  const { regionFilter } = settings;
  const pick = (regions: string[]) => onChange({ ...settings, regionFilter: regions });
  return (
    <div className="flex flex-wrap gap-2" role="group" aria-label="Regions">
      <button type="button" className="chip" aria-pressed={regionFilter.length === 0} onClick={() => pick([])}>All</button>
      {getRegions(settings.topic).map((r) => (
        <button
          key={r}
          type="button"
          className="chip"
          aria-pressed={regionFilter.includes(r)}
          onClick={() => pick(regionFilter.includes(r) ? regionFilter.filter((x) => x !== r) : [...regionFilter, r])}
        >
          {r}
        </button>
      ))}
    </div>
  );
}

export function SettingsPanel({ settings, onChange }: SettingsPanelProps) {
  const update = (patch: Partial<GameSettings>) => onChange({ ...settings, ...patch });
  const topic: Topic = settings.topic ?? 'world';
  const isUs = topic === 'us-states';
  const { mode } = settings;
  const isMatch = mode === 'versus' || mode === 'bots';
  const isCourse = mode === 'learn' && (settings.learnScope ?? 'new') !== 'new';

  const time = settings.noTimeLimit ? 'none' : settings.timeLimitSeconds === 60 ? 'blitz' : 'standard';
  const formats: { id: QuizFormat; label: string }[] = [
    { id: 'typed', label: 'Type it' },
    { id: 'locate', label: 'Find it' },
    ...(isUs ? [] : [{ id: 'flag' as const, label: 'Flags' }]),
    { id: 'mixed', label: 'Mixed' },
  ];
  const isStudy = isStudyMode(mode);
  const picksPrompts = isStudy || isMatch;

  return (
    <div className="flex flex-col gap-5">
      {isStudy && mode !== 'practice' && !isCourse && (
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
      {!isMatch && !isStudy && (
        <Group title="Answer by" note={settings.answerFormats && settings.answerFormats !== 'typed' ? 'Capitals are always typed.' : undefined}>
          <Segmented label="Answer by" options={formats} value={settings.answerFormats ?? 'typed'} onChange={(id) => update({ answerFormats: id })} />
        </Group>
      )}

      {picksPrompts && (
        <Group title="Ask about">
          <Segmented
            label="Ask about"
            options={[{ id: 'both', label: 'Both' }, { id: 'country', label: isUs ? 'States' : 'Countries' }, { id: 'capital', label: 'Capitals' }]}
            value={(isMatch ? settings.versusPrompts : settings.practicePrompts) ?? 'both'}
            onChange={(id) => update(isMatch ? { versusPrompts: id } : { practicePrompts: id })}
          />
        </Group>
      )}

      {/* Learn has these on the menu itself. */}
      {mode !== 'learn' && <Group title="Regions"><RegionPicker settings={settings} onChange={onChange} /></Group>}
    </div>
  );
}
