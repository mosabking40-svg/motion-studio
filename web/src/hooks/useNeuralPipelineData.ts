import { useCallback, useEffect, useMemo, useState } from "react";
import {
  DEFAULT_PIPELINE_FLAGS,
  fetchEditorialDashboard,
  requestEditorialPitchOrTopic,
} from "../lib/editorialApi";
import type {
  AtharBlueprint,
  EditorialDashboardPayload,
  LiveNeuralPipelineCanvasProps,
  PipelineControlFlags,
} from "../types/atharStudio";

export function useNeuralPipelineData(options: {
  externalDashboard?: EditorialDashboardPayload | null;
  pipelineFlags?: PipelineControlFlags;
  onRefreshExternal?: () => Promise<void>;
  onSelectEpisode: (episodeId: string) => void;
}): LiveNeuralPipelineCanvasProps {
  const { externalDashboard, pipelineFlags, onRefreshExternal, onSelectEpisode } = options;
  const [localData, setLocalData] = useState<EditorialDashboardPayload | null>(null);
  const [loading, setLoading] = useState<boolean>(!externalDashboard);
  const [error, setError] = useState<string | null>(null);

  const loadSelf = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const next = await fetchEditorialDashboard();
      setLocalData(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : "تعذر تحميل بيانات الشبكة العصبية.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!externalDashboard) {
      void loadSelf();
    }
  }, [externalDashboard, loadSelf]);

  const effective = externalDashboard || localData;
  const activeFlags = pipelineFlags || effective?.pipeline_flags || DEFAULT_PIPELINE_FLAGS;

  const onRefresh = useCallback(async () => {
    if (onRefreshExternal) {
      await onRefreshExternal();
      return;
    }
    await loadSelf();
  }, [onRefreshExternal, loadSelf]);

  const onTriggerHunt = useCallback(
    async (blueprint: AtharBlueprint = "athar_tiktok_ar") => {
      await requestEditorialPitchOrTopic({
        action: "hunt",
        blueprint,
        flags: activeFlags,
      });
      await onRefresh();
    },
    [activeFlags, onRefresh],
  );

  return useMemo(
    () => ({
      telemetry: effective?.telemetry || null,
      pendingPitch: effective?.pending_pitch || null,
      latestCriticReport: effective?.critic_reports?.[0] || null,
      recentEpisodes: (effective?.episodes || []).slice(0, 12),
      pipelineFlags: activeFlags,
      activeRuns: effective?.telemetry?.production_queue?.runs || [],
      loading,
      error,
      onRefresh,
      onSelectEpisode,
      onTriggerHunt,
    }),
    [effective, activeFlags, loading, error, onRefresh, onSelectEpisode, onTriggerHunt],
  );
}
