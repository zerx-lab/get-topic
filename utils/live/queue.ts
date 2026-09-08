export interface PendingAnswer {
  questionId: string;
  userAnswer: string;
}

/**
 * 待上报的用户作答增量：只保留与「上次成功发送的值」不同的题目；
 * 发送失败前不清空，下次 drain() 继续带上，保证增量最终一致。
 */
export class AnswerQueue {
  private readonly pending = new Map<string, string>();
  private readonly lastSent = new Map<string, string>();

  /** 记录一批新观测到的答案；与最近一次成功发送的值相同则不重复入队。 */
  record(diff: Map<string, string>): void {
    for (const [questionId, value] of diff) {
      if (this.lastSent.get(questionId) !== value) this.pending.set(questionId, value);
    }
  }

  drain(): PendingAnswer[] {
    return Array.from(this.pending, ([questionId, userAnswer]) => ({ questionId, userAnswer }));
  }

  /** 确认 `sent`（上一次 drain() 的返回值）已成功发出；清空其中未被更新值覆盖的部分。 */
  markSent(sent: PendingAnswer[]): void {
    for (const { questionId, userAnswer } of sent) {
      this.lastSent.set(questionId, userAnswer);
      if (this.pending.get(questionId) === userAnswer) this.pending.delete(questionId);
    }
  }

  /** 切换到新的题目集合（新报告）时调用，丢弃旧的增量与发送历史。 */
  reset(): void {
    this.pending.clear();
    this.lastSent.clear();
  }
}

export interface RemoteAnswer {
  questionId: string;
  answer: string;
  note: string;
  updatedAt: string;
}

/** 按 questionId 记录已应用到页面的 updatedAt；只放行比已应用记录更新的远程答案，避免重复应用旧值。 */
export class RemoteAnswerTracker {
  private readonly appliedAt = new Map<string, string>();

  filterNew(answers: RemoteAnswer[]): RemoteAnswer[] {
    const fresh: RemoteAnswer[] = [];
    for (const answer of answers) {
      const prev = this.appliedAt.get(answer.questionId);
      if (prev === undefined || answer.updatedAt > prev) {
        this.appliedAt.set(answer.questionId, answer.updatedAt);
        fresh.push(answer);
      }
    }
    return fresh;
  }

  /** 切换到新的题目集合（新报告）时调用，丢弃已应用历史。 */
  reset(): void {
    this.appliedAt.clear();
  }
}
