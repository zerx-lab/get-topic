import type { PageNavigation } from '../agent/types';

/** 一次导航命令：kind 为 next/prev/jump；jump 时 index 为目标题号。与 messages.ts 的 LiveNavDto 结构兼容。 */
export interface NavCommand {
  kind: 'next' | 'prev' | 'jump';
  index: number;
}

/**
 * 纯决策：把一次导航命令映射为要点击的元素 data-gt；不接触 DOM。
 * next/prev 直接取最近一次抽题记录的按钮 ref；jump 在 jumps 里按 index 查找。找不到对应控件返回 null。
 */
export function planNavigate(nav: NavCommand, navigation: PageNavigation): string | null {
  switch (nav.kind) {
    case 'next':
      return navigation.next;
    case 'prev':
      return navigation.prev;
    case 'jump':
      return navigation.jumps.find((jump) => jump.index === nav.index)?.ref ?? null;
  }
}
