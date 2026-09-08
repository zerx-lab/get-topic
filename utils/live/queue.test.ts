import { describe, expect, it } from 'vitest';
import { AnswerQueue, RemoteAnswerTracker } from './queue';

describe('AnswerQueue', () => {
  it('drains recorded diffs and keeps them queued until markSent confirms them', () => {
    const queue = new AnswerQueue();
    queue.record(new Map([['1', 'A']]));
    expect(queue.drain()).toEqual([{ questionId: '1', userAnswer: 'A' }]);
    // 未 markSent 前重复 drain（如发送失败重试）仍返回同样内容。
    expect(queue.drain()).toEqual([{ questionId: '1', userAnswer: 'A' }]);
  });

  it('clears an entry once markSent confirms that exact value was sent', () => {
    const queue = new AnswerQueue();
    queue.record(new Map([['1', 'A']]));
    queue.markSent([{ questionId: '1', userAnswer: 'A' }]);
    expect(queue.drain()).toEqual([]);
  });

  it('keeps a newer value queued when markSent only confirms a now-stale one', () => {
    const queue = new AnswerQueue();
    queue.record(new Map([['1', 'A']]));
    queue.record(new Map([['1', 'B']])); // 用户在发送期间又改了答案
    queue.markSent([{ questionId: '1', userAnswer: 'A' }]); // 确认的是旧值
    expect(queue.drain()).toEqual([{ questionId: '1', userAnswer: 'B' }]);
  });

  it('does not re-queue a value identical to the last confirmed send', () => {
    const queue = new AnswerQueue();
    queue.record(new Map([['1', 'A']]));
    queue.markSent([{ questionId: '1', userAnswer: 'A' }]);
    queue.record(new Map([['1', 'A']])); // 没有变化，不应重新入队
    expect(queue.drain()).toEqual([]);
  });

  it('reset() forgets both pending and confirmed history', () => {
    const queue = new AnswerQueue();
    queue.record(new Map([['1', 'A']]));
    queue.markSent([{ questionId: '1', userAnswer: 'A' }]);
    queue.reset();
    queue.record(new Map([['1', 'A']])); // 重置后即便值相同也应重新入队
    expect(queue.drain()).toEqual([{ questionId: '1', userAnswer: 'A' }]);
  });
});

describe('RemoteAnswerTracker', () => {
  it('passes through answers not seen before', () => {
    const tracker = new RemoteAnswerTracker();
    const answers = [{ questionId: '1', answer: 'A', note: '', updatedAt: '2026-01-01T00:00:00Z' }];
    expect(tracker.filterNew(answers)).toEqual(answers);
  });

  it('drops answers whose updatedAt is not newer than the last applied one', () => {
    const tracker = new RemoteAnswerTracker();
    const t1 = { questionId: '1', answer: 'A', note: '', updatedAt: '2026-01-01T00:00:00Z' };
    tracker.filterNew([t1]);
    expect(tracker.filterNew([t1])).toEqual([]);
    const older = { ...t1, updatedAt: '2025-12-31T00:00:00Z' };
    expect(tracker.filterNew([older])).toEqual([]);
  });

  it('passes through answers with a strictly newer updatedAt', () => {
    const tracker = new RemoteAnswerTracker();
    const t1 = { questionId: '1', answer: 'A', note: '', updatedAt: '2026-01-01T00:00:00Z' };
    tracker.filterNew([t1]);
    const t2 = { ...t1, answer: 'B', updatedAt: '2026-01-01T00:00:05Z' };
    expect(tracker.filterNew([t2])).toEqual([t2]);
  });

  it('reset() forgets applied history', () => {
    const tracker = new RemoteAnswerTracker();
    const t1 = { questionId: '1', answer: 'A', note: '', updatedAt: '2026-01-01T00:00:00Z' };
    tracker.filterNew([t1]);
    tracker.reset();
    expect(tracker.filterNew([t1])).toEqual([t1]);
  });
});
