import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  DEFAULT_SETTINGS,
  normalizeSettings,
  SETTINGS_FIELDS,
  settingsItem,
  validateSettings,
  type Settings,
  type SettingsField,
  type SettingsIssues,
} from '@/utils/settings';

/** 设置页草稿状态：加载 → 编辑 draft → save 落库并同步 saved。 */
export function useSettings() {
  const [saved, setSaved] = useState<Settings | null>(null);
  const [draft, setDraft] = useState<Settings>(DEFAULT_SETTINGS);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    settingsItem.getValue().then((value) => {
      if (cancelled) return;
      setSaved(value);
      setDraft(value);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const issues = useMemo(() => validateSettings(draft), [draft]);
  const dirty = saved !== null && JSON.stringify(saved) !== JSON.stringify(draft);

  // 未交互过的字段不显示错误，避免首次打开满屏红字；保存后全部显示。
  const [touched, setTouched] = useState<Partial<Record<SettingsField, true>>>({});
  const visibleIssues = useMemo(() => {
    const shown: SettingsIssues = {};
    for (const key of SETTINGS_FIELDS) {
      if (touched[key] && issues[key]) shown[key] = issues[key];
    }
    return shown;
  }, [issues, touched]);

  const touch = useCallback((field: SettingsField) => {
    setTouched((prev) => (prev[field] ? prev : { ...prev, [field]: true }));
  }, []);

  const update = useCallback((patch: (prev: Settings) => Settings) => {
    setDraft((prev) => patch(prev));
  }, []);

  const save = useCallback(async () => {
    setSaving(true);
    try {
      const next = normalizeSettings(draft);
      await settingsItem.setValue(next);
      setSaved(next);
      setDraft(next);
      setTouched(Object.fromEntries(SETTINGS_FIELDS.map((f) => [f, true])));
    } finally {
      setSaving(false);
    }
  }, [draft]);

  const reset = useCallback(() => {
    if (saved) setDraft(saved);
  }, [saved]);

  return {
    loaded: saved !== null,
    saved,
    draft,
    issues,
    visibleIssues,
    dirty,
    saving,
    touch,
    update,
    save,
    reset,
  };
}
