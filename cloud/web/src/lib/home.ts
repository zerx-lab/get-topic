// homeFor picks the landing surface after authentication: admins land in the
// management console, everyone else in the self-serve workspace.
export function homeFor(roles: readonly string[] | undefined): "/dashboard" | "/app" {
  return roles?.includes("admin") ? "/dashboard" : "/app";
}
