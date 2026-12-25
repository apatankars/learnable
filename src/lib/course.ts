import type { GameSettings, PromptType, SrsCard } from '../types';
import { getDataset, normalizeTopic } from './dataset';
import { isStruggling, memoryStrength, srsKey } from './srs';
import { inScope, shuffle, studyPromptTypes } from './studySession';
import type { StudyItem, StudyPlan } from './studySession';

// ── Courses ──────────────────────────────────────────────────────────────────
// A course goes over a selection from the top, in small sets: every place is
// shown, asked about twice, then tested together with a few from earlier sets.
// Nothing learned before is erased. A lesson doesn't count as recall either way
// (see reviewCard); only the answers do.

export interface CourseItem { id: string; promptType: PromptType }

export interface Course {
  items: CourseItem[]; // in the order they're taught
  done: number; // sets finished
}

export const SET_SIZE = 8;
const EARLIER_IN_TEST = 4; // places from earlier sets that join each test

export const courseSets = (course: Course): number => Math.ceil(course.items.length / SET_SIZE);

// Easiest first. Capitals follow the set that taught where their places are.
export function newCourse(settings: GameSettings, rng: () => number = Math.random): Course {
  const places = inScope(settings)
    .map((c) => ({ id: c.id, rank: c.difficulty + rng() * 0.9 }))
    .sort((a, b) => a.rank - b.rank);
  const items: CourseItem[] = [];
  for (let i = 0; i < places.length; i += SET_SIZE) {
    for (const promptType of studyPromptTypes(settings)) {
      for (const { id } of places.slice(i, i + SET_SIZE)) items.push({ id, promptType });
    }
  }
  return { items, done: 0 };
}

// Only what's slipping, weakest first.
export function weakCourse(settings: GameSettings, srs: Record<string, SrsCard>, now = Date.now()): Course {
  const types = studyPromptTypes(settings);
  const items = inScope(settings)
    .flatMap((c) => types.map((t) => srs[srsKey(c.id, t)]))
    .filter((card) => card && isStruggling(card, now))
    .sort((a, b) => memoryStrength(a, now) - memoryStrength(b, now))
    .map((card) => ({ id: card.itemId, promptType: card.promptType }));
  return { items, done: 0 };
}

// What's left of a course, as a plan for one session.
export function planCourse(course: Course, settings: GameSettings, rng: () => number = Math.random): StudyPlan {
  const sets = courseSets(course);
  const items: StudyItem[] = [];
  for (let set = course.done; set < sets; set++) {
    const start = set * SET_SIZE;
    const current = course.items.slice(start, start + SET_SIZE);
    const here = new Set(current.map((i) => i.id));
    const earlier: CourseItem[] = [];
    for (const item of shuffle(course.items.slice(0, start), rng)) {
      if (earlier.length >= EARLIER_IN_TEST) break;
      if (here.has(item.id) || earlier.some((e) => e.id === item.id)) continue;
      earlier.push(item);
    }
    items.push(
      ...current.map((i): StudyItem => ({ ...i, kind: 'lesson', set })),
      ...shuffle([...current, ...earlier], rng).map((i): StudyItem => ({ ...i, kind: 'recap', set })),
    );
  }
  return { mode: 'learn', topic: normalizeTopic(settings.topic), items, spacers: [], maxNewMisses: Infinity, sets };
}

// ── Picking up where you left off ────────────────────────────────────────────
// Kept on this device, one per selection.

const COURSES_KEY = 'learnable_courses';

function courseKey(settings: GameSettings): string {
  const regions = [...settings.regionFilter].sort().join('+') || 'all';
  return [normalizeTopic(settings.topic), regions, settings.practicePrompts ?? 'both', settings.includeDependent ? 'dependent' : 'independent'].join('|');
}

function readAll(): Record<string, Course> {
  try {
    const all = JSON.parse(localStorage.getItem(COURSES_KEY) ?? '{}');
    return all && typeof all === 'object' ? all : {};
  } catch {
    return {};
  }
}

function writeAll(courses: Record<string, Course>): void {
  try {
    localStorage.setItem(COURSES_KEY, JSON.stringify(courses));
  } catch {
    // Storage full or blocked: the course just can't be resumed.
  }
}

// Undefined unless at least one set is behind you and one ahead.
export function loadCourse(settings: GameSettings): Course | undefined {
  const course = readAll()[courseKey(settings)];
  if (!course || !Array.isArray(course.items) || !(course.done > 0) || course.done >= courseSets(course)) return undefined;
  const { byId } = getDataset(settings.topic);
  return course.items.every((i) => byId.has(i.id)) ? course : undefined;
}

export function saveCourse(settings: GameSettings, course: Course): void {
  writeAll({ ...readAll(), [courseKey(settings)]: course });
}

export function clearCourse(settings: GameSettings): void {
  const courses = readAll();
  delete courses[courseKey(settings)];
  writeAll(courses);
}
