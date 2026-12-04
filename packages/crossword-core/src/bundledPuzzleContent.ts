import type { ContentLanguage } from "./dailyLanguage.ts";
import type { LocalLanguagePack } from "./localPuzzleRepository.ts";

export async function loadBundledPuzzleContent(
  language: ContentLanguage,
): Promise<LocalLanguagePack> {
  const data =
    language === "ko"
      ? await import("../data/local-puzzles/ko.json")
      : await import("../data/local-puzzles/en.json");
  return data.default as LocalLanguagePack;
}
