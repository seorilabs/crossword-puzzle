import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import { TileHomeScreen } from '../TileHomeScreen';
import { setUiLanguage } from '../languageRepository';

test.each(['ko', 'en'] as const)(
  'free play remains available when daily dates expire or all five are done in %s',
  async language => {
    setUiLanguage(language);
    const props = {
      completedToday: 0,
      summary: undefined,
      dailyAvailable: false,
      onFree: jest.fn(),
      loading: false,
      date: '2026-10-31',
      started: false,
      streak: 0,
      week: [],
      onStart: jest.fn(),
      onResume: jest.fn(),
      onHistory: jest.fn(),
      onSettings: jest.fn(),
      onLicense: jest.fn(),
      onRetry: jest.fn(),
    };
    let renderer: ReactTestRenderer.ReactTestRenderer;
    await ReactTestRenderer.act(async () => {
      renderer = ReactTestRenderer.create(<TileHomeScreen {...props} />);
    });
    const serialized = JSON.stringify(renderer!.toJSON());
    expect(serialized).toContain(
      language === 'ko'
        ? '오늘의 퍼즐을 더 받으려면 앱을 업데이트해 주세요.'
        : 'Update the app for more daily puzzles.',
    );
    const free = renderer!.root.findAllByProps({ onPress: props.onFree })
      .find(button => button.props.accessibilityRole === 'button');
    expect(free?.props.disabled).toBe(false);
    await ReactTestRenderer.act(async () => { free!.props.onPress(); });
    expect(props.onFree).toHaveBeenCalledTimes(1);
    await ReactTestRenderer.act(async () => {
      renderer!.update(
        <TileHomeScreen {...props} completedToday={5} dailyAvailable />,
      );
    });
    expect(JSON.stringify(renderer!.toJSON())).toContain(
      language === 'ko'
        ? '오늘의 퍼즐을 모두 완성했어요.'
        : 'You’ve completed today’s puzzles.',
    );
    await ReactTestRenderer.act(async () => {
      renderer!.unmount();
    });
  },
);
