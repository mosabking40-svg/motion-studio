import { useCallback, useEffect, useState } from "react";
import {
  DEFAULT_PIPELINE_FLAGS,
  saveEditorialPipelineFlags,
} from "../lib/editorialApi";
import type { PipelineControlFlags } from "../types/atharStudio";

const FLAGS_STORAGE_KEY = "athar_pipeline_flags_v1";

function readLocalFlags(): PipelineControlFlags {
  try {
    const raw = window.localStorage.getItem(FLAGS_STORAGE_KEY);
    if (!raw) return DEFAULT_PIPELINE_FLAGS;
    const parsed = JSON.parse(raw) as Partial<PipelineControlFlags>;
    return {
      ENABLE_SCRIPT_CRITIC:
        typeof parsed.ENABLE_SCRIPT_CRITIC === "boolean"
          ? parsed.ENABLE_SCRIPT_CRITIC
          : DEFAULT_PIPELINE_FLAGS.ENABLE_SCRIPT_CRITIC,
      ENABLE_CODE_GUARD:
        typeof parsed.ENABLE_CODE_GUARD === "boolean"
          ? parsed.ENABLE_CODE_GUARD
          : DEFAULT_PIPELINE_FLAGS.ENABLE_CODE_GUARD,
      ENABLE_VISUAL_CRITIC:
        typeof parsed.ENABLE_VISUAL_CRITIC === "boolean"
          ? parsed.ENABLE_VISUAL_CRITIC
          : DEFAULT_PIPELINE_FLAGS.ENABLE_VISUAL_CRITIC,
      APPROVAL_MODE: parsed.APPROVAL_MODE === "auto" ? "auto" : "manual",
    };
  } catch {
    return DEFAULT_PIPELINE_FLAGS;
  }
}

function writeLocalFlags(flags: PipelineControlFlags): void {
  try {
    window.localStorage.setItem(FLAGS_STORAGE_KEY, JSON.stringify(flags));
  } catch {
    // ignore quota or privacy mode errors
  }
}

export function usePipelineFlags(serverFlags?: PipelineControlFlags | null) {
  const [flags, setFlags] = useState<PipelineControlFlags>(() => readLocalFlags());
  const [saving, setSaving] = useState(false);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);

  useEffect(() => {
    if (!serverFlags) return;
    setFlags((prev) => {
      const changed =
        prev.ENABLE_SCRIPT_CRITIC !== serverFlags.ENABLE_SCRIPT_CRITIC ||
        prev.ENABLE_CODE_GUARD !== serverFlags.ENABLE_CODE_GUARD ||
        prev.ENABLE_VISUAL_CRITIC !== serverFlags.ENABLE_VISUAL_CRITIC ||
        prev.APPROVAL_MODE !== serverFlags.APPROVAL_MODE;
      if (!changed) return prev;
      writeLocalFlags(serverFlags);
      return serverFlags;
    });
  }, [serverFlags]);

  const updateFlags = useCallback(async (nextFlags: PipelineControlFlags) => {
    setFlags(nextFlags);
    writeLocalFlags(nextFlags);
    setSaving(true);
    setSyncError(null);
    setSyncNotice(null);
    try {
      const result = await saveEditorialPipelineFlags(nextFlags);
      setFlags(result.flags);
      writeLocalFlags(result.flags);
      setSyncNotice(
        result.github_vars_synced
          ? "تم حفظ ومزامنة أوامر التشغيل مع Supabase و GitHub ✓"
          : "تم حفظ أوامر التشغيل في Supabase وجلسة المتصفح ✓",
      );
    } catch (err) {
      setSyncError(
        err instanceof Error ? err.message : "تعذر مزامنة الإعدادات مع الخادم.",
      );
    } finally {
      setSaving(false);
    }
  }, []);

  return {
    flags,
    saving,
    syncNotice,
    syncError,
    updateFlags,
  };
}
