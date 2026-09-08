/** 按顺序匹配的浏览器/操作系统特征；Edge/Opera 的 UA 也含 "Chrome/"，必须排在前面。 */
const BROWSER_PATTERNS: ReadonlyArray<readonly [RegExp, string]> = [
  [/Edg\//, 'Edge'],
  [/OPR\//, 'Opera'],
  [/Firefox\//, 'Firefox'],
  [/Chrome\//, 'Chrome'],
  [/Safari\//, 'Safari'],
];

const OS_PATTERNS: ReadonlyArray<readonly [RegExp, string]> = [
  [/Mac OS X/, 'macOS'],
  [/Windows/, 'Windows'],
  [/Android/, 'Android'],
  [/iPhone|iPad|iOS/, 'iOS'],
  [/Linux/, 'Linux'],
];

/** 从 User-Agent 粗略解析出「浏览器 · 操作系统」标签；不追求精确覆盖所有 UA，仅用于会话列表展示。 */
export function clientLabel(userAgent: string): string {
  const browserName = BROWSER_PATTERNS.find(([pattern]) => pattern.test(userAgent))?.[1] ?? 'Browser';
  const os = OS_PATTERNS.find(([pattern]) => pattern.test(userAgent))?.[1] ?? 'Unknown OS';
  return `${browserName} · ${os}`;
}
