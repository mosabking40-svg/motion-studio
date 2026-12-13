import { useCallback, useEffect, useMemo, useState } from "react";
import { DEFAULT_PIPELINE_FLAGS, fetchEditorialDashboard } from "../lib/editorialApi";
import type {
  AtharEpisode,
  EditorialDashboardPayload,
  LiveAssemblyRoomProps,
  PipelineControlFlags,
} from "../types/atharStudio";

export function useAssemblyRoomData(options: {
  episodeId: string;
  externalDashboard?: EditorialDashboardPayload | null;
  pipelineFlags?: PipelineControlFlags;
  onRefreshExternal?: () => Promise<void>;
  onBackToArchive: () => void;
  onOpenLegacyWorkspace?: (episode: AtharEpisode) => void;
}): LiveAssemblyRoomProps {
  const {
    episodeId,
    externalDashboard,
    pipelineFlags,
    onRefreshExternal,
    onBackToArchive,
    onOpenLegacyWorkspace,
  } = options;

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
      setError(err instanceof Error ? err.message : "تعذر تحميل بيانات غرفة المونتاج.");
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

  const matchedEpisode = useMemo(() => {
    const list = effective?.episodes || [];
    return list.find((ep) => ep.id === episodeId || ep.slug === episodeId) || null;
  }, [effective, episodeId]);

  const criticReport = useMemo(() => {
    if (matchedEpisode?.critic_report) return matchedEpisode.critic_report;
    const reports = effective?.critic_reports || [];
    const fileNum = matchedEpisode?.file_number ?? matchedEpisode?.script_json?.file_number ?? null;
    if (fileNum) {
      return reports.find((r) => Number(r.episode_number) === Number(fileNum)) || null;
    }
    return null;
  }, [matchedEpisode, effective]);

  const contactSheetUrl = useMemo(() => {
    return (
      matchedEpisode?.contact_sheet_url ||
      matchedEpisode?.script_json?.contact_sheet_url ||
      criticReport?.contact_sheet_url ||
      null
    );
  }, [matchedEpisode, criticReport]);

  const onRefresh = useCallback(async () => {
    if (onRefreshExternal) {
      await onRefreshExternal();
      return;
    }
    await loadSelf();
  }, [onRefreshExternal, loadSelf]);

  return {
    episodeId,
    episode: matchedEpisode,
    criticReport,
    contactSheetUrl,
    scriptJson: matchedEpisode?.script_json || null,
    pipelineFlags: activeFlags,
    loading,
    error,
    onBackToArchive,
    onRefresh,
    onOpenLegacyWorkspace,
  };
}
