import { cp, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { fillCrosswordTemplate } from "../packages/crossword-core/src/crosswordTemplate.ts";
import {
  ANSWER_REPEAT_DAYS,
  DAILY_PUZZLE_COUNT,
} from "../packages/crossword-core/src/dailyLanguage.ts";
import {
  DAILY_SEARCH_NODES,
  localDailyPuzzleId,
  puzzleBoardHash,
  validateGeneratedPuzzle,
} from "../packages/crossword-core/src/localPuzzleGeneration.ts";
import { lookupDailyRecipe } from "../packages/crossword-core/src/localPuzzleRepository.ts";

const {
  values: { language, out, snapshot, days },
} = parseArgs({
  options: {
    language: { type: "string" },
    out: { type: "string" },
    snapshot: { type: "string" },
    days: { type: "string" },
  },
});
if (language && !["ko", "en"].includes(language))
  throw new Error("Unknown language");
const exportDays = Number(days ?? 60);
if (out && (!snapshot || !Number.isInteger(exportDays) || exportDays < 60)) {
  throw new Error(
    "Export requires --snapshot of current Hosting and at least 60 consecutive days",
  );
}
if (out) {
  await mkdir(out, { recursive: true });
  if ((await readdir(out)).length)
    throw new Error("Export directory must be empty");
  await cp(path.join(snapshot, "puzzles"), path.join(out, "puzzles"), {
    recursive: true,
    force: false,
    errorOnExist: true,
  });
}

const offsetDate = (date, days) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400000)
    .toISOString()
    .slice(0, 10);
for (const target of language ? [language] : ["ko", "en"]) {
  const filename = `packages/crossword-core/data/local-puzzles/${target}.json`;
  const pack = JSON.parse(await readFile(filename, "utf8"));
  if (pack.language !== target || pack.calendar.length < 400)
    throw new Error(`Incomplete ${target} calendar`);
  const manifestPath = `puzzles/${target}/manifest.json`;
  const manifest = snapshot
    ? JSON.parse(await readFile(path.join(snapshot, manifestPath), "utf8"))
    : null;
  const retained = new Map(
    (manifest?.puzzles ?? []).map((row) => [row.puzzleId, row]),
  );
  const from = manifest
    ? offsetDate(
        manifest.puzzles
          .map((row) => row.date)
          .sort()
          .at(-1),
        1,
      )
    : pack.start;
  if (
    out &&
    (from < pack.start ||
      offsetDate(from, exportDays - 1) >
        offsetDate(pack.start, pack.calendar.length - 1))
  ) {
    throw new Error(
      `${target}: compatibility export outside validated calendar`,
    );
  }
  const previous = new Map(
    pack.precedingAnswers.map(([date, ids]) => [
      date,
      new Set(ids.map((id) => pack.words[id].answer)),
    ]),
  );
  const exported = [];
  let count = 0;
  for (const [offset, day] of pack.calendar.entries()) {
    if (day.length !== DAILY_PUZZLE_COUNT)
      throw new Error(`${target}: invalid count on day ${offset}`);
    const date = offsetDate(pack.start, offset);
    const dayAnswers = new Set();
    const repeatLimit = offsetDate(date, -ANSWER_REPEAT_DAYS);
    for (const pastDate of previous.keys())
      if (pastDate < repeatLimit) previous.delete(pastDate);
    for (let sequence = 1; sequence <= day.length; sequence++) {
      const { mask, words, recipe } = lookupDailyRecipe(pack, date, sequence);
      const board = fillCrosswordTemplate(
        mask,
        words,
        target,
        recipe.seed,
        DAILY_SEARCH_NODES,
      );
      const puzzleId = localDailyPuzzleId(target, date, sequence);
      if (!board || puzzleBoardHash(board) !== recipe.hash)
        throw new Error(`${puzzleId}: wrong regenerated board`);
      const puzzle = {
        ...board,
        puzzleId,
        date,
        language: target,
        dailySequence: sequence,
        alias: puzzleId,
        gridSize: 8,
        difficulty: "hard",
        packId: `${target}-daily-v1`,
        slotId: puzzleId,
      };
      const errors = validateGeneratedPuzzle(puzzle);
      if (errors.length) throw new Error(`${puzzleId}: ${errors.join(", ")}`);
      const old = retained.get(puzzleId);
      if (old) {
        if (old.path !== `/puzzles/${target}/${puzzleId}.json`) {
          throw new Error(`${puzzleId}: unexpected published path ${old.path}`);
        }
        const original = JSON.parse(
          await readFile(path.join(snapshot, old.path.slice(1)), "utf8"),
        );
        if (
          original.date !== date ||
          original.puzzleId !== puzzleId ||
          original.dailySequence !== sequence ||
          puzzleBoardHash(original) !== recipe.hash
        ) {
          throw new Error(
            `${puzzleId}: already published a different board. Preserve the public board and rebuild the candidate calendar.`,
          );
        }
      }
      for (const [index, entry] of puzzle.entries.entries()) {
        if (
          entry.answer !== pack.words[recipe.answers[index]]?.answer ||
          dayAnswers.has(entry.answer) ||
          [...previous.values()].some((answers) => answers.has(entry.answer))
        ) {
          throw new Error(`${puzzleId}: inconsistent word index or repeat`);
        }
        dayAnswers.add(entry.answer);
      }
      if (out && date >= from && date < offsetDate(from, exportDays))
        exported.push(puzzle);
      count++;
    }
    previous.set(date, dayAnswers);
  }
  if (out) {
    const targetDir = path.join(out, "puzzles", target);
    await mkdir(targetDir, { recursive: true });
    const rows = [...manifest.puzzles];
    for (const board of exported) {
      const {
        puzzleId,
        date,
        dailySequence,
        packId,
        slotId,
        difficulty,
        metrics,
      } = board;
      const publishedAt =
        target === "ko"
          ? `${date}T00:00:00+09:00`
          : `${offsetDate(date, -1)}T00:00:00Z`;
      const file = path.join(targetDir, `${puzzleId}.json`);
      await writeFile(file, JSON.stringify({ ...board, publishedAt }) + "\n", {
        flag: "wx",
      });
      rows.push({
        puzzleId,
        language: target,
        date,
        dailySequence,
        packId,
        slotId,
        difficulty,
        metrics,
        publishedAt,
        path: `/puzzles/${target}/${puzzleId}.json`,
      });
    }
    await writeFile(
      path.join(out, manifestPath),
      JSON.stringify(
        {
          ...manifest,
          generatedAt: new Date().toISOString(),
          puzzles: rows,
        },
        null,
        2,
      ) + "\n",
    );
  }
  console.log(
    `${target}: ${count} game boards match the shipped calendar, hashes, quality and answer history`,
  );
}
