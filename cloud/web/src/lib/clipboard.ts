// copyText copies plain text to the clipboard, falling back to the legacy
// execCommand path when the async Clipboard API is unavailable (older
// Safari, non-secure/http contexts, some in-app browsers).
export async function copyText(text: string): Promise<boolean> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // fall through to the legacy path below
    }
  }
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  textarea.focus();
  textarea.select();
  try {
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    document.body.removeChild(textarea);
  }
}

// loadImageAsPngBlob decodes `url` into a same-size PNG blob via a plain
// <img crossOrigin="anonymous"> + <canvas> pipeline.
//
// Screenshot and question-extra image URLs are pre-signed/public GET links
// (see media.ResolveFile on the backend) that never require an Authorization
// header, so `fetch`/`authedFetch` would add nothing here — and blindly
// forwarding a bearer token to whatever host `extra.images` points at (often
// a third-party site) would leak it. The <img>+<canvas> route also sidesteps
// the repo's no-bare-fetch-to-/api rule outright, since this never calls our
// API. If the source lacks a CORS allow-origin, drawing to canvas throws
// (tainted canvas); callers should fall back to copying the URL as text.
// (tsconfig `lib` is ES2023, which predates `Promise.withResolvers`'s
// ES2024 lib types, so the executor form is used here instead.)
function loadImageAsPngBlob(url: string): Promise<Blob> {
  return new Promise<Blob>((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        reject(new Error("canvas 2d context unavailable"));
        return;
      }
      ctx.drawImage(img, 0, 0);
      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error("canvas toBlob returned null"));
      }, "image/png");
    };
    img.onerror = () => reject(new Error(`image load failed: ${url}`));
    img.src = url;
  });
}

export type CopyImageResult = "image" | "text" | "failed";

// copyImage copies the image at `url` to the clipboard as PNG; if decoding
// or the Clipboard API's image write fails (CORS taint, unsupported
// browser), it falls back to copying the URL as text so the operator still
// gets something usable.
export async function copyImage(url: string): Promise<CopyImageResult> {
  try {
    const blob = await loadImageAsPngBlob(url);
    await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
    return "image";
  } catch {
    return (await copyText(url)) ? "text" : "failed";
  }
}
