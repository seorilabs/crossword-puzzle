import { type CrosswordWord } from "./crosswordTemplate.ts";
import {
  ANSWER_REPEAT_DAYS,
  contentDate,
  puzzleLanguage,
  type ContentLanguage,
} from "./dailyLanguage.ts";
import {
  createLocalDaily,
  createLocalFree,
  localDailyPuzzleId,
  puzzleAnswerLayoutHash,
  type FreePuzzleHistory,
  type LocalDailyRecipe,
} from "./localPuzzleGeneration.ts";
import type { PuzzleRepository } from "./repositories.ts";
import { normalizePuzzleIdentifiers } from "./puzzleIdentifiers.ts";
import type { Puzzle, PuzzleManifestItem } from "./types.ts";
import { createPuzzleSummary } from "./uiPolicy.ts";

type Recipe = LocalDailyRecipe & { answers: number[] };

export type LocalLanguagePack = {
  language: ContentLanguage;
  start: string;
  snapshot: string;
  words: CrosswordWord[];
  masks: string[][];
  precedingAnswers: [string, number[]][];
  calendar: Recipe[][];
  fallback: Pick<Puzzle, "entries" | "grid" | "metrics">[];
  published: Puzzle[];
};

export type PuzzleCacheStorage = {
  keys(): Promise<readonly string[]>;
  read(key: string): Promise<string | null>;
  write(key: string, value: string): Promise<void>;
};

const CONTENT_CACHE_PREFIX = "crossword-puzzle:content:";
const FREE_HISTORY_PREFIX = "crossword-puzzle:free-history:v1:";
const MS_PER_DAY = 86400000;
const RECENT_DAILY_DAYS = 30;

function offsetDate(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * MS_PER_DAY)
    .toISOString()
    .slice(0, 10);
}

function dayOffset(start: string, date: string): number {
  return (
    (Date.parse(`${date}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) /
    MS_PER_DAY
  );
}

function dailySummary(
  language: ContentLanguage,
  date: string,
  sequence: number,
): PuzzleManifestItem {
  const puzzleId = localDailyPuzzleId(language, date, sequence);
  return {
    source: "local_daily",
    puzzleId,
    language,
    date,
    dailySequence: sequence,
    difficulty: "hard",
    path: "",
    slotId: puzzleId,
  };
}

function readCachedPuzzle(
  raw: string | null,
  language: ContentLanguage,
): Puzzle | null {
  if (!raw) return null;
  try {
    const puzzle = JSON.parse(raw) as Puzzle;
    if (
      puzzle &&
      ["string", "number"].includes(typeof puzzle.puzzleId) &&
      typeof puzzle.date === "string" &&
      Array.isArray(puzzle.entries) &&
      Array.isArray(puzzle.grid) &&
      puzzleLanguage(puzzle) === language
    ) {
      return normalizePuzzleIdentifiers(puzzle);
    }
  } catch {
    // A stale cache entry can be skipped independently.
  }
  return null;
}

export function lookupDailyRecipe(
  pack: LocalLanguagePack,
  date: string,
  sequence: number,
) {
  const offset = dayOffset(pack.start, date);
  const day = pack.calendar[offset];
  const recipe = day?.[sequence - 1];
  if (!recipe) return null;
  const startWindow = offsetDate(date, -ANSWER_REPEAT_DAYS);
  const excluded = new Set(
    pack.precedingAnswers
      .filter(([priorDate]) => priorDate >= startWindow)
      .flatMap(([, ids]) => ids),
  );
  for (const priorDay of pack.calendar.slice(
    Math.max(0, offset - ANSWER_REPEAT_DAYS),
    offset,
  )) {
    for (const prior of priorDay)
      for (const id of prior.answers) excluded.add(id);
  }
  for (const prior of day.slice(0, sequence - 1))
    for (const id of prior.answers) excluded.add(id);
  const mask = pack.masks[recipe.template];
  if (!mask) return null;
  return {
    recipe,
    mask,
    words: pack.words.filter((_, index) => !excluded.has(index)),
  };
}

export function createLocalPuzzleRepository(options: {
  language: ContentLanguage;
  load: () => Promise<LocalLanguagePack>;
  storage: PuzzleCacheStorage;
  date?: () => string;
}) {
  const {
    language,
    load,
    storage,
    date = () => contentDate(language),
  } = options;
  let loading: Promise<LocalLanguagePack> | undefined;
  let scanning: Promise<Map<string, Puzzle>> | undefined;
  let pendingFree:
    | {
        date: string;
        epoch: number;
        result: ReturnType<typeof createLocalFree>;
      }
    | undefined;
  let generationEpoch = 0;
  let freeHistoryWrite = Promise.resolve();
  let generatedDaily:
    | { puzzleId: string; result: Promise<Puzzle | null> }
    | undefined;
  const historyKey = FREE_HISTORY_PREFIX + language;

  function pack() {
    return (loading ??= load()
      .then((value) => {
        if (value.language !== language)
          throw new Error("Wrong puzzle pack language");
        return value;
      })
      .catch((error: unknown) => {
        loading = undefined;
        throw error;
      }));
  }

  async function collectCachedPuzzles() {
    const keys = await storage.keys();
    const result = new Map<string, Puzzle>();
    for (const key of keys) {
      if (
        !key.startsWith(CONTENT_CACHE_PREFIX) ||
        /\/manifest\.json$/.test(key)
      )
        continue;
      const puzzle = await storage
        .read(key)
        .catch(() => null)
        .then((raw) => readCachedPuzzle(raw, language));
      if (puzzle) result.set(puzzle.puzzleId, puzzle);
    }
    return result;
  }

  function cachedPuzzles() {
    return (scanning ??= collectCachedPuzzles().catch(() => {
      scanning = undefined;
      return new Map<string, Puzzle>();
    }));
  }

  async function listPuzzleSummaries() {
    const [data, cached] = await Promise.all([pack(), cachedPuzzles()]);
    const today = date();
    const last = Math.min(
      dayOffset(data.start, today),
      data.calendar.length - 1,
    );
    const available = new Map<string, PuzzleManifestItem>();
    for (
      let offset = Math.max(0, last - RECENT_DAILY_DAYS + 1);
      offset <= last;
      offset++
    ) {
      data.calendar[offset].forEach((_, index) => {
        const row = dailySummary(
          language,
          offsetDate(data.start, offset),
          index + 1,
        );
        available.set(row.puzzleId, row);
      });
    }
    for (const puzzle of [...data.published, ...cached.values()]) {
      if (puzzle.date <= today)
        available.set(puzzle.puzzleId, createPuzzleSummary(puzzle));
    }
    return [...available.values()];
  }

  function generateDaily(data: LocalLanguagePack, puzzleId: string) {
    if (generatedDaily?.puzzleId === puzzleId) return generatedDaily.result;
    const match = /^(ko|en)-(\d{4})(\d{2})(\d{2})-([1-5])$/.exec(puzzleId);
    if (!match || match[1] !== language) return Promise.resolve(null);
    const targetDate = `${match[2]}-${match[3]}-${match[4]}`;
    if (targetDate > date()) return Promise.resolve(null);
    const sequence = Number(match[5]);
    const input = lookupDailyRecipe(data, targetDate, sequence);
    if (!input) return Promise.resolve(null);
    const epoch = generationEpoch;
    const result = createLocalDaily({
      ...input,
      language,
      date: targetDate,
      sequence,
      cancelled: () => generationEpoch !== epoch,
    }).then((puzzle) => {
      if (!puzzle && generatedDaily?.result === result)
        generatedDaily = undefined;
      return puzzle;
    });
    generatedDaily = { puzzleId, result };
    return result;
  }

  async function getPuzzleById(puzzleId: string) {
    const cached = (await cachedPuzzles()).get(puzzleId);
    if (cached) return cached.date <= date() ? cached : null;
    const data = await pack();
    const previous = data.published.find(
      (puzzle) => puzzle.puzzleId === puzzleId,
    );
    if (previous) return previous.date <= date() ? previous : null;
    return generateDaily(data, puzzleId);
  }

  async function readFreeHistory(): Promise<FreePuzzleHistory[]> {
    const raw = await storage.read(historyKey);
    if (!raw) return [];
    try {
      const history = JSON.parse(raw) as FreePuzzleHistory[];
      return Array.isArray(history)
        ? history
            .filter((entry) => entry?.hash && Array.isArray(entry.answers))
            .slice(0, 50)
        : [];
    } catch {
      return [];
    }
  }

  async function prepareFree() {
    const targetDate = date();
    if (
      pendingFree?.date === targetDate &&
      pendingFree.epoch === generationEpoch
    )
      return pendingFree.result;
    const epoch = generationEpoch;
    const seed = Math.floor(Math.random() * 0x100000000);
    const suffix = Math.floor(Math.random() * 0x100000000).toString(36);
    const puzzleId = `${language}-free-${Date.now().toString(36)}-${seed.toString(36)}${suffix}`;
    const result = Promise.all([pack(), freeHistoryWrite.then(readFreeHistory)])
      .then(([data, history]) =>
        createLocalFree({
          language,
          date: targetDate,
          puzzleId,
          seed,
          masks: data.masks,
          words: data.words,
          history,
          fallback: data.fallback,
          cancelled: () => generationEpoch !== epoch || date() !== targetDate,
        }),
      )
      .catch(() => null)
      .then((candidate) => {
        if (!candidate && pendingFree?.result === result)
          pendingFree = undefined;
        return candidate;
      });
    pendingFree = { date: targetDate, epoch, result };
    return result;
  }

  function rememberFree(puzzle: Puzzle) {
    pendingFree = undefined;
    const entry = {
      hash: puzzleAnswerLayoutHash(puzzle),
      answers: puzzle.entries.map((word) => word.answer),
    };
    const write = freeHistoryWrite.then(async () => {
      const history = await readFreeHistory();
      await storage.write(
        historyKey,
        JSON.stringify(
          [
            entry,
            ...history.filter((previous) => previous.hash !== entry.hash),
          ].slice(0, 50),
        ),
      );
    });
    freeHistoryWrite = write.catch(() => {});
    return write;
  }

  return {
    listPuzzleSummaries,
    getPuzzleById,
    async getPuzzleForDate(day: string) {
      return getPuzzleById(localDailyPuzzleId(language, day, 1));
    },
    prepareFree,
    rememberFree,
    cancelGeneration() {
      generationEpoch++;
      pendingFree = undefined;
      generatedDaily = undefined;
    },
  } satisfies PuzzleRepository & Record<string, unknown>;
}
