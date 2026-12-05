import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import {
  createCrosswordSearch,
  fillCrosswordTemplate,
} from "./crosswordTemplate.ts";
import {
  createLocalDaily,
  createLocalFree,
  localDailyPuzzleId,
  puzzleAnswerLayoutHash,
  puzzleBoardHash,
  validateGeneratedPuzzle,
} from "./localPuzzleGeneration.ts";
import {
  createLocalPuzzleRepository,
  type LocalLanguagePack,
} from "./localPuzzleRepository.ts";
import { shiftDateKey } from "./answerHistory.ts";
import { dailyPuzzles, languageTelemetry } from "./dailyLanguage.ts";
import { selectPlayablePuzzle } from "./continuousPlay.ts";
import { createPuzzleSummary } from "./uiPolicy.ts";

const templates = JSON.parse(
  readFileSync("data/puzzles/daily-board-templates.json", "utf8"),
);
const bank = JSON.parse(readFileSync("data/lexicon/en-wordbank.json", "utf8"));
const mask = templates.filter(
  (value: { language: string }) => value.language === "en",
)[1].mask;
const words = bank.words;
const seed = 20261204;

test("daily content is reproducible and rejected when its expected board changes", async () => {
  const filled = fillCrosswordTemplate(mask, words, "en", seed);
  assert.ok(filled);
  const recipe = { template: 0, seed, hash: puzzleBoardHash(filled) };
  const options = {
    language: "en" as const,
    date: "2026-12-08",
    sequence: 1,
    mask,
    words,
    recipe,
  };
  const board = await createLocalDaily(options);
  assert.ok(board);
  assert.equal(board.puzzleId, "en-20261208-1");
  assert.equal(puzzleBoardHash(board), recipe.hash);
  assert.deepEqual(validateGeneratedPuzzle(board), []);
  assert.equal(
    await createLocalDaily({
      ...options,
      recipe: { ...recipe, hash: "mismatch" },
    }),
    null,
  );
});

test("the same search can run one step at a time and stop using a deterministic limit", () => {
  const steps = createCrosswordSearch(mask, words, "en", seed);
  assert.equal(steps.next().done, false);
  let result = steps.next();
  while (!result.done) result = steps.next();
  assert.deepEqual(
    result.value,
    fillCrosswordTemplate(mask, words, "en", seed),
  );
  assert.equal(fillCrosswordTemplate(mask, words, "en", seed, 0), null);
});

test("the offline repository can resume older numeric IDs with a broken bundled pack", async () => {
  const filled = fillCrosswordTemplate(mask, words, "en", seed)!;
  const key =
    "crossword-puzzle:content:https://archived.example/puzzles/26112601.json";
  const values = new Map([
    [
      key,
      JSON.stringify({
        ...filled,
        puzzleId: 26112601,
        date: "2026-11-26",
        gridSize: 8,
      }),
    ],
  ]);
  const repo = createLocalPuzzleRepository({
    language: "ko",
    date: () => "2026-12-08",
    load: async () => {
      throw new Error("bundle unavailable");
    },
    storage: {
      keys: async () => [...values.keys()],
      read: async (name) => values.get(name) ?? null,
      write: async (name, value) => {
        values.set(name, value);
      },
    },
  });
  assert.equal((await repo.getPuzzleById("26112601"))?.puzzleId, "26112601");
});

test("a completed or unused free board cannot become a daily slot", async () => {
  const board = fillCrosswordTemplate(mask, words, "en", seed)!;
  const id = "en-free-test";
  const date = "2026-12-08";
  const options = {
    language: "en" as const,
    date,
    puzzleId: id,
    seed,
    masks: [],
    words,
    history: [],
    fallback: [board],
  };
  const result = await createLocalFree(options);
  assert.ok(result?.usedFallback);
  const summary = createPuzzleSummary(result.puzzle);
  assert.equal(dailyPuzzles([summary], "en", date).length, 0);
  assert.equal(selectPlayablePuzzle([summary], {}, "en", date), undefined);
  assert.equal(
    selectPlayablePuzzle(
      [summary],
      { [id]: { attemptsUsed: 1 } },
      "en",
      date,
      undefined,
      true,
    )?.puzzleId,
    id,
  );
  assert.deepEqual(languageTelemetry(result.puzzle, "en"), {
    content_language: "en",
    ui_language: "en",
    puzzle_source: "local_free",
  });
  const history = [{ hash: puzzleAnswerLayoutHash(board), answers: [] }];
  assert.equal(await createLocalFree({ ...options, history }), null);
});

test("the bundled pack can replay a canonical future slot while hiding it before its date", async () => {
  const data = JSON.parse(
    readFileSync("packages/crossword-core/data/local-puzzles/en.json", "utf8"),
  ) as LocalLanguagePack;
  let today = shiftDateKey(data.start, -1);
  const id = localDailyPuzzleId(data.language, data.start, 1);
  const repo = createLocalPuzzleRepository({
    language: "en",
    date: () => today,
    load: async () => data,
    storage: {
      keys: async () => [],
      read: async () => null,
      write: async () => {},
    },
  });
  assert.equal(await repo.getPuzzleById(id), null);
  today = data.start;
  const puzzle = await repo.getPuzzleById(id);
  assert.ok(puzzle);
  assert.equal(puzzle.source, "local_daily");
  assert.equal(puzzleBoardHash(puzzle), data.calendar[0][0].hash);
});
