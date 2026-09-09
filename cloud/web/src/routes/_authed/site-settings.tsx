import { ConnectError } from "@connectrpc/connect";
import { createConnectQueryKey, useMutation, useQuery } from "@connectrpc/connect-query";
import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { DownloadIcon, PackageIcon, UploadIcon, XIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { Can } from "@/components/can";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { listRoles } from "@/gen/zerx/v1/role-RoleService_connectquery";
import {
  getSiteSettings,
  updateSiteSettings,
} from "@/gen/zerx/v1/site-SiteSettingsService_connectquery";
import { formatBytes } from "@/lib/bytes";
import { useI18n } from "@/lib/i18n";
import { authedFetch } from "@/lib/transport";

export const Route = createFileRoute("/_authed/site-settings")({ component: SiteSettingsPage });

function errMsg(err: unknown, fallback: string) {
  return err instanceof ConnectError ? err.message : fallback;
}

interface Uploaded {
  key: string;
  url: string;
  name: string;
  size: number;
}

// uploadPublic posts a file to /api/upload as a public blob and returns its
// record, or throws with the server's message.
async function uploadPublic(file: File): Promise<Uploaded> {
  const fd = new FormData();
  fd.append("file", file);
  fd.append("visibility", "public");
  const res = await authedFetch("/api/upload", { method: "POST", body: fd });
  if (!res.ok) {
    throw new Error(await res.text().catch(() => ""));
  }
  return (await res.json()) as Uploaded;
}

// PluginPackage is the locally staged plugin zip: either the server's current
// one or a fresh upload awaiting save.
interface PluginPackage {
  key: string;
  fileName: string;
  size: bigint | number;
  uploadedAt: string;
}

function SiteSettingsPage() {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const { data, isPending } = useQuery(getSiteSettings, {});
  const { data: rolesData } = useQuery(listRoles);

  const [name, setName] = useState("");
  const [logo, setLogo] = useState("");
  const [domain, setDomain] = useState("");
  const [registerEnabled, setRegisterEnabled] = useState(true);
  const [registerDefaultRole, setRegisterDefaultRole] = useState("user");
  const [plugin, setPlugin] = useState<PluginPackage | null>(null);
  const [pluginVersion, setPluginVersion] = useState("");
  const [uploading, setUploading] = useState(false);
  const [uploadingPlugin, setUploadingPlugin] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const pluginInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (data) {
      setName(data.name);
      setLogo(data.logo);
      setDomain(data.domain);
      setRegisterEnabled(data.registerEnabled);
      setRegisterDefaultRole(data.registerDefaultRole || "user");
      setPlugin(
        data.plugin
          ? {
              key: data.plugin.key,
              fileName: data.plugin.fileName,
              size: data.plugin.size,
              uploadedAt: data.plugin.uploadedAt,
            }
          : null,
      );
      setPluginVersion(data.plugin?.version ?? "");
    }
  }, [data]);

  const mutation = useMutation(updateSiteSettings, {
    onSuccess: async () => {
      toast.success(t("sitePage.savedToast"));
      await queryClient.invalidateQueries({
        queryKey: createConnectQueryKey({ schema: getSiteSettings, cardinality: "finite" }),
      });
    },
    onError: (err) => toast.error(errMsg(err, t("register.failed"))),
  });

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      const body = await uploadPublic(file);
      if (body.url) setLogo(body.url);
    } catch (err) {
      toast.error((err instanceof Error && err.message) || t("register.failed"));
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  const handlePluginUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.name.toLowerCase().endsWith(".zip")) {
      toast.error(t("sitePage.pluginZipOnly"));
      if (pluginInputRef.current) pluginInputRef.current.value = "";
      return;
    }
    setUploadingPlugin(true);
    try {
      const body = await uploadPublic(file);
      setPlugin({
        key: body.key,
        fileName: body.name,
        size: body.size,
        uploadedAt: new Date().toISOString(),
      });
      toast.success(t("sitePage.pluginUploadedToast"));
    } catch (err) {
      toast.error((err instanceof Error && err.message) || t("register.failed"));
    } finally {
      setUploadingPlugin(false);
      if (pluginInputRef.current) pluginInputRef.current.value = "";
    }
  };

  const handleSave = () => {
    mutation.mutate({
      name,
      logo,
      domain,
      registerEnabled,
      registerDefaultRole,
      pluginKey: plugin?.key ?? "",
      pluginVersion,
    });
  };

  // The staged package is unsaved when it differs from the server's key.
  const pluginDirty = (plugin?.key ?? "") !== (data?.plugin?.key ?? "");

  return (
    <div className="flex h-full min-h-0 flex-col gap-6 overflow-auto">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">{t("sitePage.title")}</h1>
        <p className="text-sm text-muted-foreground">{t("sitePage.subtitle")}</p>
      </div>

      <Card className="max-w-2xl p-6">
        <div className="flex flex-col gap-6">
          <div className="space-y-2">
            <Label htmlFor="site-name">{t("sitePage.name")}</Label>
            <Input
              id="site-name"
              value={name}
              placeholder={t("sitePage.namePlaceholder")}
              disabled={isPending}
              onChange={(e) => setName(e.target.value)}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="site-logo">{t("sitePage.logo")}</Label>
            <div className="flex items-center gap-3">
              <Input
                id="site-logo"
                value={logo}
                placeholder={t("sitePage.logoPlaceholder")}
                disabled={isPending}
                onChange={(e) => setLogo(e.target.value)}
              />
              <Button
                type="button"
                variant="outline"
                disabled={uploading}
                onClick={() => inputRef.current?.click()}
              >
                <UploadIcon className="size-4" />
                {uploading ? t("sitePage.uploading") : t("sitePage.uploadLogo")}
              </Button>
              <input
                ref={inputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => void handleUpload(e)}
              />
            </div>
            {logo ? (
              <img
                src={logo}
                alt={t("sitePage.logo")}
                className="mt-2 h-16 w-16 rounded border object-contain"
              />
            ) : null}
          </div>

          <div className="space-y-2">
            <Label htmlFor="site-domain">{t("sitePage.domain")}</Label>
            <Input
              id="site-domain"
              value={domain}
              placeholder={t("sitePage.domainPlaceholder")}
              disabled={isPending}
              onChange={(e) => setDomain(e.target.value)}
            />
          </div>

          <div className="flex items-start justify-between gap-4 rounded-lg border border-border px-4 py-3">
            <div className="space-y-1">
              <Label htmlFor="site-register">{t("sitePage.registerEnabled")}</Label>
              <p className="text-sm text-muted-foreground">{t("sitePage.registerEnabledHint")}</p>
            </div>
            <Switch
              id="site-register"
              checked={registerEnabled}
              disabled={isPending}
              onCheckedChange={setRegisterEnabled}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="site-register-role">{t("sitePage.registerDefaultRole")}</Label>
            <Select
              value={registerDefaultRole}
              onValueChange={setRegisterDefaultRole}
              disabled={isPending}
            >
              <SelectTrigger id="site-register-role" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(rolesData?.roles ?? [])
                  .filter((role) => role.code !== "admin")
                  .map((role) => (
                    <SelectItem key={role.code} value={role.code}>
                      {role.name || role.code}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
            <p className="text-sm text-muted-foreground">{t("sitePage.registerDefaultRoleHint")}</p>
          </div>

          <div className="space-y-3 rounded-lg border border-border px-4 py-3">
            <div className="space-y-1">
              <Label>{t("sitePage.plugin")}</Label>
              <p className="text-sm text-muted-foreground">{t("sitePage.pluginHint")}</p>
            </div>

            {plugin ? (
              <div className="flex items-center gap-3 rounded-md bg-muted/50 px-3 py-2 text-sm">
                <PackageIcon className="size-4 shrink-0 text-muted-foreground" />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium text-foreground">{plugin.fileName}</p>
                  <p className="text-xs text-muted-foreground">
                    {formatBytes(plugin.size)}
                    {" · "}
                    {new Date(plugin.uploadedAt).toLocaleString()}
                    {pluginDirty ? ` · ${t("sitePage.pluginUnsaved")}` : ""}
                  </p>
                </div>
                {data?.plugin && !pluginDirty ? (
                  <Button type="button" variant="ghost" size="sm" asChild>
                    <a href={data.plugin.downloadUrl} download>
                      <DownloadIcon className="size-4" />
                      {t("sitePage.pluginDownload")}
                    </a>
                  </Button>
                ) : null}
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label={t("sitePage.pluginRemove")}
                  title={t("sitePage.pluginRemove")}
                  onClick={() => setPlugin(null)}
                >
                  <XIcon className="size-4" />
                </Button>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">{t("sitePage.pluginNone")}</p>
            )}

            <div className="flex items-center gap-3">
              <Input
                id="site-plugin-version"
                value={pluginVersion}
                placeholder={t("sitePage.pluginVersionPlaceholder")}
                disabled={isPending || !plugin}
                onChange={(e) => setPluginVersion(e.target.value)}
              />
              <Button
                type="button"
                variant="outline"
                disabled={uploadingPlugin}
                onClick={() => pluginInputRef.current?.click()}
              >
                <UploadIcon className="size-4" />
                {uploadingPlugin ? t("sitePage.uploading") : t("sitePage.pluginUpload")}
              </Button>
              <input
                ref={pluginInputRef}
                type="file"
                accept=".zip,application/zip"
                className="hidden"
                onChange={(e) => void handlePluginUpload(e)}
              />
            </div>
          </div>

          <Can code="site:update">
            <div>
              <Button disabled={mutation.isPending || isPending} onClick={handleSave}>
                {mutation.isPending ? t("sitePage.saving") : t("sitePage.save")}
              </Button>
            </div>
          </Can>
        </div>
      </Card>
    </div>
  );
}
