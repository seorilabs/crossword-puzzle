"""Run the app's local puzzle and previous-install paths against development apps."""
import argparse
import asyncio
import json
import re
from datetime import datetime
from pathlib import Path

from playwright.async_api import async_playwright

from bilingual_journey import assert_fits, choose_entry, choose_letter, seed, solve, storage_key
from continuous_journey import AD_HISTORY_KEY, ad_history


START = re.compile(r"^(오늘의 퍼즐 풀기|Play today.s puzzle)(?:\s*›)?$")
RESUME = re.compile(r"^(이어서 풀기|Continue puzzle)(?:\s*›)?$")
FREE = re.compile(r"^(자유 풀기|Free play)(?:\s*›)?$")
NEXT_FREE = re.compile(r"^(다음 자유 퍼즐 풀기|Play next free puzzle)(?:\s*›)?$")


def get_arguments():
    parser = argparse.ArgumentParser()
    parser.add_argument('--platform', choices=['web', 'android', 'ios'], required=True)
    parser.add_argument('--language', choices=['ko', 'en'], required=True)
    parser.add_argument('--legacy', type=Path)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--width', type=int, default=390)
    parser.add_argument('--height', type=int, default=844)
    parser.add_argument('--complete', action='store_true')
    parser.add_argument('--port', type=int)
    return parser.parse_args()


async def run(browser, options):
    platform, language = options.platform, options.language
    legacy = json.loads(options.legacy.read_text()) if options.legacy else None
    day = '2026-12-09' if not legacy else f"{legacy['puzzleId'][3:7]}-{legacy['puzzleId'][7:9]}-{legacy['puzzleId'][9:11]}"
    at = f'{day}T12:00:00+00:00'
    values = {AD_HISTORY_KEY: ad_history(at)}
    if legacy:
        for key, value in legacy['localStorage'].items():
            if key.startswith('crossword-native-qa:') or key.startswith('crossword-web-qa:'):
                key = key.split(':', 3 if key.startswith('crossword-native-qa:') else 2)[-1]
            values[key] = value
    run_id = f'local-{platform}-{language}-{"upgrade" if legacy else "new"}'
    context = await browser.new_context(
        viewport={'width': options.width, 'height': options.height},
        locale='en-US' if language == 'en' else 'ko-KR', timezone_id='Asia/Seoul',
    )
    page = await context.new_page()
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.set_default_timeout(15_000)
    await page.clock.set_fixed_time(datetime.fromisoformat(at))
    await seed(page, platform=platform, run_id=run_id, language=language, values=values,
               qa={'interstitialOutcome': 'unready'})
    requests = []

    async def abort_puzzle(route):
        if route.request.resource_type not in ('fetch', 'xhr'):
            await route.continue_()
            return
        requests.append(route.request.url)
        await route.abort('internetdisconnected')

    await page.route('**/puzzles/**', abort_puzzle)
    native = platform != 'web'
    port = options.port or (4182 if native else 4183)
    url = f'http://127.0.0.1:{port}/?run={run_id}' + (f'&platform={platform}' if native else '')
    board = page.get_by_test_id('tile-board') if native else page.locator('.tileBoard')
    output = options.output
    output.mkdir(parents=True, exist_ok=True)
    await page.goto(url, wait_until='domcontentloaded')
    try:
        await page.get_by_role('button', name=RESUME if legacy else START).first.click()
    except Exception:
        await page.screenshot(path=str(output / 'start-error.png'))
        (output / 'start-error.txt').write_text('\n'.join([await page.locator('body').inner_text(), *errors]))
        raise
    await board.wait_for()
    await page.wait_for_function(
        "selector => document.querySelector(selector)?.contains(document.activeElement)",
        arg='[data-testid="tile-board"]' if native else '.tileBoard',
    )
    puzzle_id = legacy['puzzleId'] if legacy else f'{language}-{day.replace("-", "")}-1'

    def key(name):
        return storage_key(platform, run_id, name)

    async def read(name):
        return await page.evaluate("key => JSON.parse(localStorage.getItem(key) || 'null')", key(name))

    archived = await read('crossword-puzzle:archive:record:' + puzzle_id)
    assert archived and archived['puzzle']['puzzleId'] == puzzle_id, (platform, language, puzzle_id)
    if legacy:
        progress_key = 'crossword-puzzle:progress:' + puzzle_id
        expected = json.loads(values[progress_key])
        actual = await read(progress_key)
        assert actual['cellValues'] == expected['cellValues']
        assert actual['tileInput']['selectionHistory'] == expected['tileInput']['selectionHistory']
    else:
        assert archived['puzzle']['source'] == 'local_daily'
        await page.screenshot(path=str(output / 'daily.png'))
        await page.goto(url, wait_until='domcontentloaded')
        await page.get_by_role('button', name=FREE).first.click()
        await board.wait_for()
        archive = await read('crossword-puzzle:archive:index')
        free_id = next(item for item in archive if item.startswith(f'{language}-free-'))
        free = (await read('crossword-puzzle:archive:record:' + free_id))['puzzle']
        assert free['source'] == 'local_free' and free['puzzleId'] == free_id
        title = page.get_by_text(re.compile(r'^(자유 풀기|Free play)(?:\s+[0-9]+/[0-9]+)?$'))
        await title.first.wait_for()
        await assert_fits(page, board, width=options.width, height=options.height, native=native)
        await page.screenshot(path=str(output / 'free.png'))
        if options.complete:
            await solve(page, free, language=language, native=native, step=lambda _: None)
            await page.get_by_role('button', name=NEXT_FREE).first.click()
            await board.wait_for()
            next_archive = await read('crossword-puzzle:archive:index')
            assert next_archive[0] != free_id and next_archive[0].startswith(f'{language}-free-')
            events = await page.evaluate('() => window.__crosswordQa.events')
            opportunities = [event for event in events if event['name'] == 'ad_opportunity']
            assert any(event.get('params', {}).get('puzzle_source') == 'local_free' for event in opportunities)
        else:
            word = next(entry for entry in free['entries'] if len(entry['answer']) >= 3)
            await choose_entry(page, word, language=language, native=native)
            await choose_letter(page, word['answer'][0], language=language)
            progress_key = 'crossword-puzzle:progress:' + free_id
            await page.wait_for_function("key => Boolean(JSON.parse(localStorage.getItem(key) || 'null')?.tileInput?.selectionHistory?.length)", arg=key(progress_key))
            before = await read(progress_key)
            await page.goto(url, wait_until='domcontentloaded')
            await page.get_by_role('button', name=RESUME).first.click()
            await board.wait_for()
            after = await read(progress_key)
            assert before['tileInput']['selectionHistory'] == after['tileInput']['selectionHistory']

    assert not requests, requests
    events = await page.evaluate('() => window.__crosswordQa.events')
    (output / 'journey.json').write_text(json.dumps({
        'platform': platform, 'language': language, 'legacy': bool(legacy), 'puzzleId': puzzle_id,
        'requests': requests, 'events': events, 'verdict': 'pass',
    }, ensure_ascii=False, indent=2))
    await context.close()


async def main():
    options = get_arguments()
    async with async_playwright() as playwright:
        browser = await playwright.chromium.launch()
        try:
            await run(browser, options)
        finally:
            await browser.close()


if __name__ == '__main__':
    asyncio.run(main())
