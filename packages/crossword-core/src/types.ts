export type Direction = "across" | "down";

export type CellCoordinate = {
  row: number;
  col: number;
};

export type Bounds = {
  minRow: number;
  maxRow: number;
  minCol: number;
  maxCol: number;
};

export type PuzzleEntry = {
  id: string;
  answer: string;
  clue: string;
  clueSource?: string;
  senseKey?: string;
  synsetId?: string;
  sourceLemma?: string;
  direction: Direction;
  row: number;
  col: number;
  generatedBy: "placed" | "auto";
  needsManualClue?: boolean;
  vocabularyLevel?: string;
};

export type PuzzleQualityCheck = {
  key: string;
  pass: boolean;
  actual: number;
  expected: number;
};

export type PuzzleQuality = {
  pass: boolean;
  checks: PuzzleQualityCheck[];
  ratios: {
    autoRunRatio: number;
    multiCrossRatio: number;
  };
  thresholds: Record<string, number>;
};

export type PuzzleMetrics = {
  autoRunCount: number;
  bboxDensity: number;
  crossCells: number;
  crossRatio: number;
  filledCells: number;
  multiCrossEntries: number;
  placedWordCount: number;
  wordCount: number;
};

export type PuzzleSource = "published" | "local_daily" | "local_free";

export type Puzzle = {
  source?: PuzzleSource;
  language?: import("./dailyLanguage.ts").ContentLanguage;
  dailySequence?: number;
  alias?: string;
  puzzleId: string;
  date: string;
  difficulty: "easy" | "hard";
  gridSize: number;
  grid: string[][];
  entries: PuzzleEntry[];
  metrics: PuzzleMetrics;
  packId?: string;
  publishedAt?: string;
  quality?: PuzzleQuality;
  slotId?: string;
  // 주제(테마) 퍼즐일 때만 채워지는 주제 식별값·라벨(#236). 일반 퍼즐은 생략.
  themeTag?: string;
  themeLabel?: string;
};

export type PuzzleSlot = {
  answer: string;
  cells: CellCoordinate[];
  col: number;
  direction: Direction;
  row: number;
};

export type PuzzleEntryReference = Pick<
  PuzzleEntry,
  "answer" | "col" | "direction" | "id" | "row"
>;

export type PuzzleSlotValidation = {
  answerMismatches: Array<{
    entry: PuzzleEntryReference;
    slot: PuzzleSlot;
  }>;
  duplicateEntries: Array<{
    col: number;
    direction: Direction;
    entries: PuzzleEntryReference[];
    row: number;
  }>;
  entryWithoutSlots: PuzzleEntryReference[];
  missingEntries: PuzzleSlot[];
  pass: boolean;
  slots: PuzzleSlot[];
};

export type PuzzleManifestItem = {
  source?: PuzzleSource;
  language?: import("./dailyLanguage.ts").ContentLanguage;
  dailySequence?: number;
  alias?: string;
  date: string;
  difficulty?: Puzzle["difficulty"];
  metrics?: PuzzleMetrics;
  packId?: string;
  path: string;
  publishedAt?: string;
  puzzleId: string;
  quality?: PuzzleQuality;
  slotId?: string;
  // 주제(테마) 퍼즐 식별값·라벨(#236). 일반 퍼즐 항목은 생략.
  themeTag?: string;
  themeLabel?: string;
};

export type PuzzleManifest = {
  dailyPolicy?: {
    version: 1;
    singleFromDate: string;
    vocabularyPolicy: "familiar-v1";
  };
  days?: number;
  diversityThresholds?: {
    historyLimit: number;
    maxSameDateSharedAnswers: number;
    maxScaffoldSimilarity: number;
    maxSharedAnswerRatio: number;
    // 발행 정답 이력(answer-history.json) 배제 창. 이력 도입 이전 manifest 에는 없다.
    answerHistoryDays?: number;
    fragmentHistoryDays?: number;
    answerHistoryPath?: string;
  };
  generatedAt?: string;
  keep?: number;
  qualityThresholds?: Record<string, number>;
  puzzles: PuzzleManifestItem[];
  startDate?: string;
  wordBank?: {
    license?: {
      name: string;
      spdx: string;
      url: string;
    };
    path: string;
    rawWordCount?: number;
    sourceName?: string;
    sourceUrl?: string;
    wordCount?: number;
  };
};

export type SavedProgress = {
  cellValues: Record<string, string>;
  earnedHintCredits: number;
  hintCount: number;
  // 사용자가 "정답 보기"로 단어를 공개했는지 여부. 노힌트/첫 도전 배지와
  // 최고 기록 판정에서 제외하기 위해 진행상태에 보존한다. 구버전 저장 데이터에는
  // 없으므로 optional이며, 로드 시 false로 정규화한다.
  revealUsed?: boolean;
  // 연필(임시) 모드로 입력한 셀 키 목록(`"row,col"`). 확신 없는 글자를 회색으로
  // 구분 렌더하기 위한 표시용 메타데이터이며, 정오/완료 판정에는 영향을 주지
  // 않는다(판정은 cellValues 값만 본다). 구버전 저장 데이터에는 없으므로
  // optional이며, 로드 시 빈 배열로 정규화한다.
  tentativeCells?: string[];
  // 확정된 교차 및 힌트 글자와 미확정 타일 선택을 구분한다. 글자 자체는
  // cellValues에만 저장하며 구버전 저장에는 이 메타데이터가 없다.
  tileInput?: LetterTileProgress;
};

export type LetterTileProgress = {
  version: 1;
  confirmedCells: string[];
  selectionHistory: string[];
  entryId: string;
  activeCellKey: string;
};

export type ReviewEntry = PuzzleEntry & {
  crossPoints: string[];
};
