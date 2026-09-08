import { createFileRoute } from "@tanstack/react-router";

import { LiveWorkspace, parseLiveSearch } from "@/components/live/live-workspace";

export const Route = createFileRoute("/_authed/live")({
  validateSearch: parseLiveSearch,
  component: LiveWorkspace,
});
