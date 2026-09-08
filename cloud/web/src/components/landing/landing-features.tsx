import {
  CameraIcon,
  CopyIcon,
  FolderIcon,
  PlugZapIcon,
  ShieldCheckIcon,
  ZapIcon,
} from "lucide-react";

import { Card } from "@/components/ui/card";
import { useI18n } from "@/lib/i18n";

const features = [
  { icon: ZapIcon, key: "aiExtract" },
  { icon: CameraIcon, key: "screenshot" },
  { icon: FolderIcon, key: "examBank" },
  { icon: PlugZapIcon, key: "live" },
  { icon: CopyIcon, key: "copy" },
  { icon: ShieldCheckIcon, key: "ownership" },
] as const;

// LandingFeatures is the capability grid: what the plugin + cloud service do
// end to end, from detection to export to live remote answering.
export function LandingFeatures() {
  const { t } = useI18n();

  return (
    <section id="features" className="bg-muted/40 py-20">
      <div className="mx-auto w-full max-w-6xl px-4 md:px-6">
        <div className="mx-auto max-w-2xl text-center">
          <h2 className="text-3xl font-bold tracking-tight text-foreground sm:text-4xl">
            {t("landing.features.title")}
          </h2>
          <p className="mt-3 text-muted-foreground">{t("landing.features.subtitle")}</p>
        </div>

        <div className="mt-14 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {features.map((feature) => (
            <Card key={feature.key} className="gap-3 p-6">
              <div className="flex size-10 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <feature.icon className="size-5" />
              </div>
              <h3 className="text-base font-semibold text-foreground">
                {t(`landing.features.items.${feature.key}.title`)}
              </h3>
              <p className="text-sm leading-relaxed text-muted-foreground">
                {t(`landing.features.items.${feature.key}.desc`)}
              </p>
            </Card>
          ))}
        </div>
      </div>
    </section>
  );
}
