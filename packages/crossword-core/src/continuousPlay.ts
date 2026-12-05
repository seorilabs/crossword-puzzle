import { isFreePuzzleId, puzzleLanguage, type ContentLanguage } from "./dailyLanguage.ts";
import type { PuzzleManifestItem } from "./types.ts";

export type PlayableState = {
  completedAt?: string;
  attemptsUsed?: number;
  maxAttempts?: number;
  hasProgress?: boolean;
  lastStartedAt?: string;
};

export function allAvailablePuzzlesCompleted(
  rows: readonly PuzzleManifestItem[],
  states: Readonly<Record<string, PlayableState>>,
  language: ContentLanguage,
  today: string,
  justCompletedId?: string,
): boolean {
  const available = rows.filter(
    (row) => puzzleLanguage(row) === language && row.date <= today,
  );
  return (
    available.length > 0 &&
    available.every(
      (row) =>
        !!states[row.puzzleId]?.completedAt || row.puzzleId === justCompletedId,
    )
  );
}

export function getEmptyPuzzleMessage(
  rows: readonly PuzzleManifestItem[],
  states: Readonly<Record<string, PlayableState>>,
  language: ContentLanguage,
  today: string,
  options: { offline: boolean; justCompletedId?: string },
) {
  // An offline cache is only a subset of the published puzzles.
  if (options.offline) return "오프라인에서 풀 수 있는 판이 없어요.";
  return allAvailablePuzzlesCompleted(
    rows,
    states,
    language,
    today,
    options.justCompletedId,
  )
    ? "모든 판을 완성했어요"
    : "지금 풀 수 있는 판이 없어요.";
}

// A manifest is metadata only. This policy never downloads a board.
export function selectPlayablePuzzle(
  rows: readonly PuzzleManifestItem[],
  states: Readonly<Record<string, PlayableState>>,
  language: ContentLanguage,
  today: string,
  excludeId?: string,
  todayOrInProgress = false,
): PuzzleManifestItem | undefined {
  const unique = new Map(rows.map((row) => [row.puzzleId, row]));
  const candidates = [...unique.values()].filter((row) => {
    const state = states[row.puzzleId];
    const started = state?.hasProgress || (state?.attemptsUsed ?? 0) > 0;
    const eligible = todayOrInProgress
      ? started || (row.date === today && !isFreePuzzleId(row.puzzleId))
      : !isFreePuzzleId(row.puzzleId);
    return (
      eligible &&
      puzzleLanguage(row) === language &&
      row.date <= today &&
      row.puzzleId !== excludeId &&
      !state?.completedAt &&
      (state?.attemptsUsed ?? 0) < (state?.maxAttempts ?? 3)
    );
  });
  const rank = (row: PuzzleManifestItem) => {
    const state = states[row.puzzleId];
    return state?.hasProgress || (state?.attemptsUsed ?? 0) > 0
      ? 0
      : row.date === today
        ? 1
        : 2;
  };
  return candidates.sort(
    (a, b) =>
      rank(a) - rank(b) ||
      (rank(a) === 0
        ? (states[b.puzzleId]?.lastStartedAt ?? "").localeCompare(
            states[a.puzzleId]?.lastStartedAt ?? "",
          )
        : 0) ||
      b.date.localeCompare(a.date) ||
      (a.dailySequence ?? 1) - (b.dailySequence ?? 1) ||
      a.puzzleId.localeCompare(b.puzzleId),
  )[0];
}
