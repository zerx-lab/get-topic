/** djb2 字符串 hash：`${长度}:${hash 的 36 进制}`;不防碰撞,只用于比较文本是否变化。 */
export function djb2(text: string): string {
  let hash = 5381;
  for (let i = 0; i < text.length; i += 1) {
    hash = (hash * 33) ^ text.charCodeAt(i);
  }

  return `${text.length}:${(hash >>> 0).toString(36)}`;
}

/**
 * 把 `serializePage` 产出的精简 HTML 折叠成一个用于比较内容是否变化的指纹：
 * 去标签、去掉所有数字（倒计时 / 进度 / 分数等每秒变动的文本不应触发切题）、
 * 把连续空白折成一个空格、掐头去尾后做一次简单 hash。
 * 不追求防碰撞，只用于判断“页面文本看起来变了没有”（题目切换检测）。
 */
export function pageFingerprint(html: string): string {
  const text = html
    .replace(/<[^>]*>/g, ' ')
    .replace(/[0-9０-９]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  return djb2(text);
}
