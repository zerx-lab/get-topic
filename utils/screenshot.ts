/** 检测时对当前可视区域的截图；后续随题目一并提交云端。 */
export interface Screenshot {
  /** `data:image/jpeg;base64,…` */
  dataUrl: string;
  mimeType: 'image/jpeg';
  /** 物理像素尺寸（视口 × devicePixelRatio）。 */
  width: number;
  height: number;
  capturedAt: string;
}

export const SCREENSHOT_QUALITY = 85;

/** data URL 的 base64 载荷字节数，用于展示与后续上传体积估算。 */
export function screenshotBytes(dataUrl: string): number {
  const comma = dataUrl.indexOf(',');
  const payload = comma === -1 ? '' : dataUrl.slice(comma + 1);
  const padding = payload.endsWith('==') ? 2 : payload.endsWith('=') ? 1 : 0;
  return Math.floor((payload.length * 3) / 4) - padding;
}
