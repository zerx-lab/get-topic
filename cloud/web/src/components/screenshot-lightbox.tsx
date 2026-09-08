import { ExternalLinkIcon, ZoomInIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { Screenshot } from "@/gen/zerx/v1/exam_pb";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

// ScreenshotLightbox renders a report screenshot thumbnail that expands into a
// full-size dialog on click. Shared by the question detail dialog and the
// live session detail panel — both display the same zerx.v1.Screenshot.
// thumbnailClassName overrides the thumbnail's size constraint (default max-h-72).
export function ScreenshotLightbox({
  screenshot,
  thumbnailClassName = "max-h-72",
}: {
  screenshot: Screenshot | undefined;
  thumbnailClassName?: string;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  if (!screenshot) {
    return <p className="text-muted-foreground">{t("questions.screenshotNone")}</p>;
  }
  const meta = `${t("questions.dimensions", { width: screenshot.width, height: screenshot.height })} · ${t("questions.capturedAt")}: ${screenshot.capturedAt ? new Date(screenshot.capturedAt).toLocaleString() : "—"}`;

  return (
    <div className="space-y-2">
      <button
        type="button"
        onClick={() => setOpen(true)}
        title={t("questions.screenshotZoomHint")}
        className="group relative block w-full cursor-zoom-in overflow-hidden rounded-md border bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-hidden"
      >
        <img src={screenshot.url} alt="" className={cn("block w-full object-contain object-top", thumbnailClassName)} />
        <span className="absolute inset-0 flex items-center justify-center bg-black/0 opacity-0 transition group-hover:bg-black/30 group-hover:opacity-100">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-background/90 px-3 py-1 text-xs font-medium text-foreground shadow">
            <ZoomInIcon className="size-3.5" />
            {t("questions.screenshotZoomHint")}
          </span>
        </span>
      </button>
      <p className="text-xs text-muted-foreground">{meta}</p>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="flex max-h-[95vh] w-auto max-w-[95vw] flex-col gap-3 p-4 sm:max-w-[95vw]">
          <DialogHeader className="pr-8">
            <DialogTitle className="text-base">{t("questions.screenshotZoomTitle")}</DialogTitle>
            <DialogDescription>{meta}</DialogDescription>
          </DialogHeader>
          <div className="min-h-0 flex-1 overflow-auto rounded-md border bg-muted/40">
            <img
              src={screenshot.url}
              alt=""
              className="mx-auto block max-h-[80vh] max-w-full object-contain"
            />
          </div>
          <DialogFooter>
            <Button variant="outline" size="sm" asChild>
              <a href={screenshot.url} target="_blank" rel="noreferrer">
                <ExternalLinkIcon />
                {t("questions.openOriginal")}
              </a>
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
