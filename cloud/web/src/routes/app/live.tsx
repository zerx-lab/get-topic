import { createFileRoute } from "@tanstack/react-router";

import { LiveWorkspace, parseLiveSearch } from "@/components/live/live-workspace";
import { PermissionProvider } from "@/lib/permissions";

export const Route = createFileRoute("/app/live")({
  validateSearch: parseLiveSearch,
  component: AppLivePage,
});

// LiveWorkspace renders its own title / room picker and uses <Can
// code="live:answer">, which reads PermissionContext. The /_authed layout
// provides that via PermissionProvider; the self-serve /app layout does not,
// so this route supplies its own.
function AppLivePage() {
  return (
    <PermissionProvider>
      <div className="min-h-[70vh]">
        <LiveWorkspace />
      </div>
    </PermissionProvider>
  );
}
