import type { Puzzle } from "../../packages/crossword-core/src";

type KeyValueStorage = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
};

export type PuzzleArchiveRecord = {
  cachedAt: string;
  completedAt?: string;
  // 완료 시점에 동결한 힌트 사용 수. 노힌트 완료 집계를 진행상태(progress) 저장소
  // 의존 없이 archive 기록만으로 판정하기 위해 보존한다(구버전 기록엔 없을 수 있음).
  hintCount?: number;
  puzzle: Puzzle;
  puzzleId: string;
  // 완료 시점에 동결한 정답 보기 사용 여부. 위 hintCount와 함께 노힌트 판정에 쓴다.
  revealUsed?: boolean;
  startedAt?: string;
};

export type PuzzleArchiveSaveOptions = {
  required?: boolean;
  prepareLaunch?: boolean;
  canPublishLaunch?: () => boolean;
  completedAt?: string;
  hintCount?: number;
  revealUsed?: boolean;
  startedAt?: string;
};

type LocalPuzzleArchiveRepositoryOptions = {
  keyPrefix?: string;
  storage?: KeyValueStorage | null;
};

function getDefaultStorage(): KeyValueStorage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

function getArchiveIndexKey(keyPrefix: string) {
  return `${keyPrefix}:index`;
}

function getArchiveRecordKey(keyPrefix: string, puzzleId: string) {
  return `${keyPrefix}:record:${puzzleId}`;
}

function readArchiveIndex(storage: KeyValueStorage, keyPrefix: string) {
  try {
    const raw = storage.getItem(getArchiveIndexKey(keyPrefix));
    const value = raw == null ? [] : (JSON.parse(raw) as unknown);

    return Array.isArray(value)
      ? value.filter((item): item is string => typeof item === "string")
      : [];
  } catch {
    return [];
  }
}

function writeArchiveIndex(
  storage: KeyValueStorage,
  keyPrefix: string,
  puzzleIds: string[],
) {
  storage.setItem(
    getArchiveIndexKey(keyPrefix),
    JSON.stringify([...new Set(puzzleIds)]),
  );
}

function normalizeArchiveRecord(value: unknown): PuzzleArchiveRecord | null {
  if (value == null || typeof value !== "object") {
    return null;
  }

  const record = value as Partial<PuzzleArchiveRecord>;

  if (
    typeof record.puzzleId !== "string" ||
    typeof record.cachedAt !== "string" ||
    record.puzzle == null ||
    typeof record.puzzle !== "object"
  ) {
    return null;
  }

  return {
    cachedAt: record.cachedAt,
    completedAt:
      typeof record.completedAt === "string" ? record.completedAt : undefined,
    hintCount:
      typeof record.hintCount === "number" && Number.isFinite(record.hintCount)
        ? Math.max(0, Math.floor(record.hintCount))
        : undefined,
    puzzle: record.puzzle as Puzzle,
    puzzleId: record.puzzleId,
    revealUsed:
      typeof record.revealUsed === "boolean" ? record.revealUsed : undefined,
    startedAt:
      typeof record.startedAt === "string" ? record.startedAt : undefined,
  };
}

function sortArchiveRecords(records: PuzzleArchiveRecord[]) {
  return [...records].sort((left, right) =>
    (
      right.completedAt ??
      right.startedAt ??
      right.cachedAt
    ).localeCompare(left.completedAt ?? left.startedAt ?? left.cachedAt),
  );
}

export function createLocalPuzzleArchiveRepository({
  keyPrefix = "crossword-puzzle:archive",
  storage = getDefaultStorage(),
}: LocalPuzzleArchiveRepositoryOptions = {}) {
  return {
    async loadPuzzle(puzzleId: string) {
      if (storage == null) {
        return null;
      }

      try {
        const raw = storage.getItem(getArchiveRecordKey(keyPrefix, puzzleId));
        const record = normalizeArchiveRecord(
          raw == null ? null : JSON.parse(raw),
        );

        return record?.puzzle ?? null;
      } catch {
        return null;
      }
    },

    async listPuzzles() {
      if (storage == null) {
        return [];
      }

      const records: PuzzleArchiveRecord[] = [];

      for (const puzzleId of readArchiveIndex(storage, keyPrefix)) {
        try {
          const raw = storage.getItem(getArchiveRecordKey(keyPrefix, puzzleId));
          const record = normalizeArchiveRecord(
            raw == null ? null : JSON.parse(raw),
          );

          if (record != null) {
            records.push(record);
          }
        } catch {
          // Ignore corrupted local records.
        }
      }

      return sortArchiveRecords(records);
    },

    async savePuzzle(puzzle: Puzzle, options: PuzzleArchiveSaveOptions = {}) {
      if (storage == null) {
        if (options.required) throw new Error("Puzzle archive storage is unavailable");
        return;
      }

      try {
        const recordKey = getArchiveRecordKey(keyPrefix, puzzle.puzzleId);
        const rawPrevious = storage.getItem(recordKey);
        const previous = normalizeArchiveRecord(
          rawPrevious == null ? null : JSON.parse(rawPrevious),
        );
        const now = new Date().toISOString();
        const nextRecord: PuzzleArchiveRecord = {
          cachedAt: now,
          completedAt: options.completedAt ?? previous?.completedAt,
          // 노힌트 판정 신호는 완료 저장 시 동결하고, 이후 메타 저장에선 기존 값을 보존한다.
          hintCount: options.hintCount ?? previous?.hintCount,
          puzzle,
          puzzleId: puzzle.puzzleId,
          revealUsed: options.revealUsed ?? previous?.revealUsed,
          startedAt: previous?.startedAt ?? options.startedAt,
        };
        storage.setItem(recordKey, JSON.stringify(nextRecord));
        if (options.prepareLaunch || options.canPublishLaunch?.() === false) {
          return;
        }
        const nextIndex = [
          puzzle.puzzleId,
          ...readArchiveIndex(storage, keyPrefix).filter(
            (item) => item !== puzzle.puzzleId,
          ),
        ];

        writeArchiveIndex(storage, keyPrefix, nextIndex);
      } catch (error) {
        if (options.required) throw error;
        // Local persistence is best effort.
      }
    },

    async discardUnopenedPuzzle(puzzleId: string) {
      if (storage == null) return;
      const index = readArchiveIndex(storage, keyPrefix);
      if (index.includes(puzzleId)) {
        writeArchiveIndex(storage, keyPrefix, index.filter(id => id !== puzzleId));
      }
      storage.removeItem(getArchiveRecordKey(keyPrefix, puzzleId));
    },
  };
}
