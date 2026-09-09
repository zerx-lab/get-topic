import { ClockIcon, PlayIcon } from "lucide-react";
import { useState } from "react";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { useI18n } from "@/lib/i18n";

// Static assets under web/public are copied verbatim into the SPA bundle and
// served by the Go embed handler, which supports Range requests so the
// browser can seek without downloading the whole file. The poster is a frame
// pulled from the same recording; the video is remuxed with `faststart` so
// playback begins before the download completes.
const DEMO_VIDEO_SRC = "/demo/get-topic-demo.mp4";
const DEMO_POSTER_SRC = "/demo/get-topic-demo-poster.jpg";

// LandingDemo shows a still frame of the product walkthrough inside a
// browser-window frame. Clicking anywhere on it opens a lightbox that mounts
// the <video> on demand — the 5 MB file is never requested until the visitor
// asks for it, and unmounting the dialog stops playback.
export function LandingDemo() {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);

  return (
    <section id="demo" className="relative scroll-mt-16 overflow-hidden py-20">
      <div
        aria-hidden="true"
        className="absolute top-1/2 left-1/2 -z-10 h-[28rem] w-[60rem] max-w-full -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary/15 blur-3xl"
      />

      <div className="mx-auto w-full max-w-6xl px-4 md:px-6">
        <div className="mx-auto max-w-2xl text-center">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/20 bg-primary/10 px-3 py-1 text-xs font-medium text-primary">
            <PlayIcon className="size-3.5 fill-current" />
            {t("landing.demo.badge")}
          </span>
          <h2 className="mt-4 text-3xl font-bold tracking-tight text-foreground sm:text-4xl">
            {t("landing.demo.title")}
          </h2>
          <p className="mt-3 text-muted-foreground">
            {t("landing.demo.subtitle")}
          </p>
        </div>

        <Dialog open={open} onOpenChange={setOpen}>
          <DialogTrigger asChild>
            <button
              type="button"
              aria-label={t("landing.demo.play")}
              className="group mx-auto mt-12 block w-full max-w-4xl overflow-hidden rounded-2xl border border-border bg-card text-left shadow-2xl shadow-primary/10 outline-none transition-[transform,box-shadow] duration-300 hover:-translate-y-1 hover:shadow-primary/20 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
            >
              <div className="relative aspect-[9/5] overflow-hidden bg-muted">
                <img
                  src={DEMO_POSTER_SRC}
                  alt=""
                  width={1600}
                  height={889}
                  loading="lazy"
                  decoding="async"
                  className="size-full object-cover object-top transition-transform duration-500 ease-out group-hover:scale-[1.03]"
                />
                {/* darken slightly so the play button reads on any frame */}
                <div className="absolute inset-0 bg-gradient-to-t from-black/50 via-black/10 to-transparent transition-opacity duration-300 group-hover:opacity-90" />

                {/* play button */}
                <div className="absolute inset-0 flex items-center justify-center">
                  <span className="relative flex size-20 items-center justify-center">
                    <span className="absolute inset-0 animate-ping rounded-full bg-primary/40 [animation-duration:2.4s]" />
                    <span className="relative flex size-20 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg shadow-primary/40 ring-8 ring-primary/20 transition-transform duration-300 group-hover:scale-110">
                      <PlayIcon className="ml-1 size-8 fill-current" />
                    </span>
                  </span>
                </div>

                {/* caption */}
                <div className="absolute inset-x-0 bottom-0 flex items-end justify-between gap-4 p-4 sm:p-6">
                  <span className="text-sm font-semibold text-white drop-shadow sm:text-base">
                    {t("landing.demo.play")}
                  </span>
                  <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-black/50 px-3 py-1 text-xs font-medium text-white backdrop-blur-sm">
                    <ClockIcon className="size-3.5" />
                    {t("landing.demo.duration")}
                  </span>
                </div>
              </div>
            </button>
          </DialogTrigger>

          <DialogContent className="max-w-[calc(100%-1rem)] gap-0 overflow-hidden border-0 bg-black p-0 text-white shadow-2xl sm:max-w-5xl [&_[data-slot=dialog-close]]:z-10 [&_[data-slot=dialog-close]]:rounded-full [&_[data-slot=dialog-close]]:bg-black/60 [&_[data-slot=dialog-close]]:p-1.5 [&_[data-slot=dialog-close]]:opacity-100">
            <DialogTitle className="sr-only">
              {t("landing.demo.dialogTitle")}
            </DialogTitle>
            <DialogDescription className="sr-only">
              {t("landing.demo.dialogDescription")}
            </DialogDescription>
            <video
              src={DEMO_VIDEO_SRC}
              poster={DEMO_POSTER_SRC}
              controls
              autoPlay
              playsInline
              preload="metadata"
              className="aspect-[1800/1072] w-full bg-black outline-none"
            >
              {t("landing.demo.unsupported")}
            </video>
          </DialogContent>
        </Dialog>
      </div>
    </section>
  );
}
