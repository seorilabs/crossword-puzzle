import { evaluateAnswerVariety } from "./answerVariety.ts";
import {
  createCrosswordSearch,
  type CrosswordWord,
} from "./crosswordTemplate.ts";
import { languagePolicy, type ContentLanguage } from "./dailyLanguage.ts";
import { validatePuzzleSlots } from "./puzzle.ts";
import type { Puzzle } from "./types.ts";

type Board = Pick<Puzzle, "entries" | "grid" | "metrics">;

export type LocalDailyRecipe = {
  template: number;
  seed: number;
  hash: string;
};

type SearchOptions = {
  cancelled?: () => boolean;
};

export function puzzleGenerationTime(): number {
  const runtime = globalThis as { performance?: { now: () => number } };
  return runtime.performance?.now() ?? Date.now();
}

function hashParts(value: string): string {
  let high = 0x811c9dc5;
  let low = 0x9747b28c;
  for (let index = 0; index < value.length; index++) {
    const unit = value.charCodeAt(index);
    high = Math.imul(high ^ unit, 0x01000193);
    low = Math.imul(low ^ unit, 0x5bd1e995);
  }
  return [high, low]
    .map((part) => (part >>> 0).toString(16).padStart(8, "0"))
    .join("");
}

export function puzzleBoardHash(
  board: Pick<Puzzle, "entries" | "grid">,
): string {
  const entries = board.entries.map((entry) => [
    entry.id,
    entry.direction,
    entry.row,
    entry.col,
    entry.answer,
    entry.clue,
  ]);
  return hashParts(JSON.stringify([board.grid, entries]));
}

export function puzzleAnswerLayoutHash(board: Pick<Puzzle, "grid">): string {
  return hashParts(JSON.stringify(board.grid));
}

export function validateGeneratedPuzzle(puzzle: Puzzle): string[] {
  const language = puzzle.language ?? "ko";
  const policy = languagePolicy(language);
  const [min, max] = policy.words;
  const errors: string[] = [];
  if (
    puzzle.gridSize !== 8 ||
    puzzle.grid.length !== 8 ||
    puzzle.grid.some((row) => row.length !== 8)
  ) {
    return ["grid-size"];
  }
  if (puzzle.entries.length < min || puzzle.entries.length > max)
    errors.push("word-count");
  if (
    puzzle.entries.some(
      (entry) =>
        !entry.clue.trim() || !entry.clueSource || entry.needsManualClue,
    )
  )
    errors.push("clue");
  const answers = puzzle.entries.map((entry) => entry.answer);
  if (new Set(answers).size !== answers.length) errors.push("duplicate-answer");
  const alphabet = language === "ko" ? /^[가-힣]{2,8}$/u : /^[A-Z]{2,8}$/;
  if (answers.some((answer) => !alphabet.test(answer))) errors.push("alphabet");
  if (policy.hangulVariety && !evaluateAnswerVariety(answers).pass)
    errors.push("hangul-variety");
  if (!validatePuzzleSlots(puzzle).pass) errors.push("slots");

  const cells = new Map<number, number[]>();
  for (const [index, entry] of puzzle.entries.entries()) {
    for (let offset = 0; offset < entry.answer.length; offset++) {
      const row = entry.row + (entry.direction === "down" ? offset : 0);
      const col = entry.col + (entry.direction === "across" ? offset : 0);
      const key = row * puzzle.gridSize + col;
      const indices = cells.get(key) ?? [];
      indices.push(index);
      cells.set(key, indices);
    }
  }

  let crosses = 0;
  const counts = puzzle.entries.map(() => 0);
  const links = puzzle.entries.map(() => new Set<number>());
  for (const indices of cells.values()) {
    if (indices.length < 2) continue;
    crosses++;
    for (const index of indices) {
      counts[index]++;
      for (const other of indices) if (other !== index) links[index].add(other);
    }
  }
  const visited = new Set<number>();
  const pending = puzzle.entries.length ? [0] : [];
  while (pending.length) {
    const index = pending.pop()!;
    if (visited.has(index)) continue;
    visited.add(index);
    pending.push(...links[index]);
  }
  if (visited.size !== puzzle.entries.length) errors.push("connected");
  if (crosses < cells.size * policy.minCrossRatio) errors.push("cross-ratio");
  if (
    counts.filter((count) => count >= 2).length <
    puzzle.entries.length * policy.minMultiCrossRatio
  ) {
    errors.push("multi-cross-ratio");
  }
  return errors;
}

async function solve(
  mask: readonly string[],
  words: readonly CrosswordWord[],
  language: ContentLanguage,
  seed: number,
  maxNodes: number,
  cancelled?: () => boolean,
): Promise<Board | null> {
  const search = createCrosswordSearch(mask, words, language, seed, maxNodes);
  let start = puzzleGenerationTime();
  while (!cancelled?.()) {
    const step = search.next();
    if (step.done) return step.value;
    if (puzzleGenerationTime() - start >= 12) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      start = puzzleGenerationTime();
    }
  }
  search.return(null);
  return null;
}

export function localDailyPuzzleId(
  language: ContentLanguage,
  date: string,
  sequence: number,
): string {
  return `${language}-${date.replaceAll("-", "")}-${sequence}`;
}

export const DAILY_SEARCH_NODES = 2_048;

export async function createLocalDaily(
  options: SearchOptions & {
    language: ContentLanguage;
    date: string;
    sequence: number;
    mask: readonly string[];
    words: readonly CrosswordWord[];
    recipe: LocalDailyRecipe;
  },
): Promise<Puzzle | null> {
  const { language, date, sequence, words, mask, recipe, cancelled } = options;
  const board = await solve(
    mask,
    words,
    language,
    recipe.seed,
    DAILY_SEARCH_NODES,
    cancelled,
  );
  if (!board || puzzleBoardHash(board) !== recipe.hash) return null;
  const puzzleId = localDailyPuzzleId(language, date, sequence);
  const puzzle: Puzzle = {
    ...board,
    puzzleId,
    date,
    language,
    source: "local_daily",
    dailySequence: sequence,
    difficulty: "hard",
    gridSize: 8,
    packId: `${language}-daily-v1`,
    slotId: puzzleId,
    alias: puzzleId,
  };
  return validateGeneratedPuzzle(puzzle).length ? null : puzzle;
}

export type FreePuzzleHistory = { hash: string; answers: string[] };

export async function createLocalFree(
  options: SearchOptions & {
    language: ContentLanguage;
    date: string;
    puzzleId: string;
    seed: number;
    masks: readonly (readonly string[])[];
    words: readonly CrosswordWord[];
    history: readonly FreePuzzleHistory[];
    fallback: readonly Board[];
  },
): Promise<{ puzzle: Puzzle; usedFallback: boolean } | null> {
  const {
    language,
    date,
    puzzleId,
    seed,
    masks,
    words,
    history,
    fallback,
    cancelled,
  } = options;
  const hashes = new Set(history.slice(0, 50).map((entry) => entry.hash));
  const deadline = puzzleGenerationTime() + 1_450;
  const timedOut = () =>
    Boolean(cancelled?.()) || puzzleGenerationTime() >= deadline;
  function accepted(board: Board | null) {
    if (!board || hashes.has(puzzleAnswerLayoutHash(board))) return null;
    const puzzle: Puzzle = {
      ...board,
      puzzleId,
      date,
      language,
      source: "local_free",
      difficulty: "hard",
      gridSize: 8,
    };
    return validateGeneratedPuzzle(puzzle).length ? null : puzzle;
  }
  for (const windowSize of [10, 6, 3, 0]) {
    if (timedOut() || !masks.length) break;
    const excluded = new Set(
      history.slice(0, windowSize).flatMap((entry) => entry.answers),
    );
    const eligible = words.filter((word) => !excluded.has(word.answer));
    for (let attempt = 0; attempt < 3 && !timedOut(); attempt++) {
      const attemptSeed = (seed + windowSize * 65537 + attempt * 7727) >>> 0;
      const mask = masks[attemptSeed % masks.length];
      const board = await solve(
        mask,
        eligible,
        language,
        attemptSeed,
        144,
        timedOut,
      );
      const puzzle = accepted(board);
      if (puzzle && !cancelled?.()) return { puzzle, usedFallback: false };
    }
  }
  if (cancelled?.()) return null;
  for (const board of fallback) {
    const puzzle = accepted(board);
    if (puzzle) return { puzzle, usedFallback: true };
  }
  return null;
}
