import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { fillCrosswordTemplate } from "../packages/crossword-core/src/crosswordTemplate.ts";
import {
  DAILY_PUZZLE_COUNT,
  ANSWER_REPEAT_DAYS,
} from "../packages/crossword-core/src/dailyLanguage.ts";
import {
  DAILY_SEARCH_NODES,
  localDailyPuzzleId,
  puzzleAnswerLayoutHash,
  puzzleBoardHash,
  validateGeneratedPuzzle,
} from "../packages/crossword-core/src/localPuzzleGeneration.ts";

const { values } = parseArgs({
  options: {
    snapshot: { type: "string" },
    out: { type: "string" },
    language: { type: "string" },
    days: { type: "string", default: "400" },
  },
});
const { language, snapshot, out } = values;
const days = Number(values.days);
if (
  !snapshot ||
  !out ||
  !["ko", "en"].includes(language) ||
  !Number.isInteger(days) ||
  days < 1
) {
  throw new Error(
    "Usage: node scripts/prepare-local-puzzle-content.mjs --snapshot DIR --out DIR --language ko|en [--days 400]",
  );
}

const read = async (file) => JSON.parse(await readFile(file, "utf8"));
const readSnapshot = (file) => read(path.join(snapshot, file));
const manifestPath = `puzzles/${language}/manifest.json`;
const manifest = await readSnapshot(manifestPath);
const legacyManifest =
  language === "ko" ? await readSnapshot("puzzles/manifest.json") : null;
const rows = [...manifest.puzzles, ...(legacyManifest?.puzzles ?? [])];
const dated = manifest.puzzles.map((row) => row.date).sort();
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const dateOffset = (date, days) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400000)
    .toISOString()
    .slice(0, 10);
const start = dateOffset(dated.at(-1), 1);
const published = await Promise.all(
  rows.map(async (row) => {
    const localPath = row.path.replace(/^\//, "");
    if (!/^puzzles\/(?:ko\/|en\/)?[^/]+\.json$/.test(localPath))
      throw new Error(`Unexpected puzzle path ${row.path}`);
    const puzzle = await readSnapshot(localPath);
    if (row.puzzleId !== puzzle.puzzleId || row.date !== puzzle.date)
      throw new Error(`Wrong content for ${row.puzzleId}`);
    return puzzle;
  }),
);
const approved =
  language === "ko" ? await read("data/lexicon/ko-daily-clues.json") : null;
const approvedClues = new Map(
  approved?.approved.map(({ answer, clue }) => [answer, clue]),
);
const denied = new Set(approved?.excluded);
const bank = await read(
  language === "ko"
    ? "data/lexicon/krdict-puzzle-wordbank.json"
    : "data/lexicon/en-wordbank.json",
);
const alphabet = language === "ko" ? /^[가-힣]{2,8}$/u : /^[A-Z]{2,8}$/;
const words = [
  ...new Map(
    bank.words
      .filter(
        (word) =>
          word.allowForPuzzle !== false &&
          alphabet.test(word.answer) &&
          !denied.has(word.answer) &&
          (approvedClues.has(word.answer) ||
            (!word.needsManualClue && word.clue?.trim())),
      )
      .map((word) => [
        word.answer,
        {
          answer: word.answer,
          clue: approvedClues.get(word.answer) ?? word.clue,
          clueSource: word.clueSource,
          senseKey: word.senseKey,
          synsetId: word.synsetId,
          sourceLemma: word.sourceLemma,
        },
      ]),
  ).values(),
];
const wordIndex = new Map(words.map((word, index) => [word.answer, index]));
const masks = (await read("data/puzzles/daily-board-templates.json"))
  .filter((template) => template.language === language)
  .map((template) => template.mask);

const publishedHistory = published.map((puzzle) => ({
  date: puzzle.date,
  answers: puzzle.entries.map((entry) => entry.answer),
}));
for (const file of language === "ko"
  ? ["puzzles/answer-history.json", "puzzles/ko/prior-answer-history.json"]
  : []) {
  publishedHistory.push(...(await readSnapshot(file)).puzzles);
}
const preceding = new Map();
for (const row of publishedHistory) {
  if (row.date < dateOffset(start, -ANSWER_REPEAT_DAYS) || row.date >= start)
    continue;
  const previous = preceding.get(row.date) ?? new Set();
  for (const answer of row.answers)
    if (wordIndex.has(answer)) previous.add(wordIndex.get(answer));
  preceding.set(row.date, previous);
}
const precedingAnswers = [...preceding]
  .sort(([a], [b]) => a.localeCompare(b))
  .map(([date, indices]) => [date, [...indices].sort((a, b) => a - b)]);

const onlineManifestHash = sha256(
  await readFile(path.join(snapshot, manifestPath)),
);
console.log(
  `${language}: ${published.length} published boards, ${words.length} words, ${masks.length} masks, from ${start}`,
);
const calendar = [];
const fallback = [];
const fallbackHashes = new Set();
for (let day = 0; day < days; day++) {
  const date = dateOffset(start, day);
  const excluded = new Set(
    precedingAnswers
      .filter(([previous]) => previous >= dateOffset(date, -ANSWER_REPEAT_DAYS))
      .flatMap(([, indices]) => indices),
  );
  for (const earlier of calendar.slice(-ANSWER_REPEAT_DAYS)) {
    for (const recipe of earlier)
      for (const index of recipe.answers) excluded.add(index);
  }
  const recipes = [];
  for (let sequence = 1; sequence <= DAILY_PUZZLE_COUNT; sequence++) {
    const eligible = words.filter((_, index) => !excluded.has(index));
    for (let attempt = 0; attempt < 3000; attempt++) {
      const template =
        (day * DAILY_PUZZLE_COUNT + sequence + attempt * 67) % masks.length;
      const seed =
        (20261204 + day * 5003 + sequence * 137 + attempt * 7727) >>> 0;
      const board = fillCrosswordTemplate(
        masks[template],
        eligible,
        language,
        seed,
        Math.min(DAILY_SEARCH_NODES, attempt >= 100 ? 600 : 128),
      );
      if (!board) continue;
      const puzzle = {
        ...board,
        language,
        date,
        puzzleId: localDailyPuzzleId(language, date, sequence),
        gridSize: 8,
        difficulty: "hard",
      };
      if (validateGeneratedPuzzle(puzzle).length) continue;
      const answers = board.entries.map((entry) => wordIndex.get(entry.answer));
      recipes.push({ template, seed, hash: puzzleBoardHash(board), answers });
      for (const index of answers) excluded.add(index);
      if (fallback.length < 16) {
        const key = puzzleAnswerLayoutHash(board);
        if (!fallbackHashes.has(key)) {
          fallback.push(board);
          fallbackHashes.add(key);
        }
      }
      break;
    }
    if (recipes.length !== sequence)
      throw new Error(`No valid board for ${language} ${date} #${sequence}`);
  }
  calendar.push(recipes);
  if (day % 10 === 0)
    console.log(`${language}: verified day ${day + 1}/${days} (${date})`);
}
await mkdir(out, { recursive: true });
const payload = {
  language,
  start,
  snapshot: onlineManifestHash,
  words,
  masks,
  precedingAnswers,
  calendar,
  fallback,
  published,
};
await writeFile(
  path.join(out, `${language}.json`),
  JSON.stringify(payload) + "\n",
);
console.log(
  `${language}: wrote ${calendar.length * DAILY_PUZZLE_COUNT} validated daily recipes to ${out}`,
);
