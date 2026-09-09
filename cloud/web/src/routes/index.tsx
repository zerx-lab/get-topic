import { createFileRoute } from "@tanstack/react-router";

import { LandingFaq } from "@/components/landing/landing-faq";
import { LandingDemo } from "@/components/landing/landing-demo";
import { LandingFeatures } from "@/components/landing/landing-features";
import { LandingFooter } from "@/components/landing/landing-footer";
import { LandingHeader } from "@/components/landing/landing-header";
import { LandingHero } from "@/components/landing/landing-hero";
import { LandingInstall } from "@/components/landing/landing-install";
import { LandingPricing } from "@/components/landing/landing-pricing";
import { LandingSteps } from "@/components/landing/landing-steps";

// The public marketing homepage. Anyone can view it — signed-out visitors see
// sign in/register CTAs, signed-in members see shortcuts into their workspace
// (and the admin console, if applicable). Unlike the rest of the app, this
// route never redirects: "/" is the product's front door.
export const Route = createFileRoute("/")({
  component: LandingPage,
});

function LandingPage() {
  return (
    <div className="min-h-svh bg-background">
      <LandingHeader />
      <main>
        <LandingHero />
        <LandingDemo />
        <LandingSteps />
        <LandingFeatures />
        <LandingPricing />
        <LandingInstall />
        <LandingFaq />
      </main>
      <LandingFooter />
    </div>
  );
}
