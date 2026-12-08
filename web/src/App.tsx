import React, { useCallback, useEffect, useMemo, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import {
  AlertTriangle,
  BarChart3,
  Film,
  FolderOpen,
  Loader2,
  Settings,
  Zap,
} from "lucide-react";
import { AnalyticsAndPlaybookView } from "./components/AnalyticsAndPlaybookView";
import { CommandCenterHome } from "./components/CommandCenterHome";
import { EpisodeFolderWorkspace } from "./components/EpisodeFolderWorkspace";
import { FactoryLibraryView } from "./components/FactoryLibraryView";
import { LoginScreen } from "./components/LoginScreen";
import { SettingsView } from "./components/SettingsView";
import { TrackBStudioPage } from "./track_b/TrackBStudioPage";
import { buildEpisodeSlug, formatNetworkErrorAr } from "./lib/arabic";
import { safeReadJsonResponse } from "./lib/http";
import {
  computeNextFileNumber,
  deriveBookFolderInfo,
  formatDossierBadge,
  getDefaultStudioSettings,
  insertEpisodeWithGrowthFallback,
  loadChannelPlaybookSafe,
  loadStudioSettingsSafe,
  resolveFileNumber,
} from "./lib/factory";
import {
  getActionsUrl,
  isGitHubConfigured,
  loadGitHubSettings,
  triggerAtharWorkflow,
} from "./lib/github";
import { isSupabaseConfigured, supabase } from "./lib/supabase";
import type {
  ChannelPlaybook,
  ClonedWinnerIdea,
  Episode,
  EpisodeStatus,
  ExploitMode,
  GitHubSettings,
  JuryDecision,
  Platform,
  ProductionMode,
  PublishKit,
  ScriptJson,
  StudioSettings,
  ThemeSelection,
  ToneIntensity,
  WorkflowMode,
} from "./types";

type TopView = "home" | "archive" | "analytics" | "settings" | "workspace";

export const App: React.FC = () => {
  const [session, setSession] = useState<Session | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [activeTrack, setActiveTrack] = useState<"track_a" | "track_b">(() =>
    typeof window !== "undefined" && window.location.hash === "#track-b" ? "track_b" : "track_a",
  );

  const [githubSettings, setGithubSettings] = useState<GitHubSettings>(() =>
    loadGitHubSettings(),
  );
  const [studioSettings, setStudioSettings] = useState<StudioSettings>(() =>
    getDefaultStudioSettings(),
  );

  const [episodes, setEpisodes] = useState<Episode[]>([]);
  const [playbook, setPlaybook] = useState<ChannelPlaybook | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [topView, setTopView] = useState<TopView>("home");

  const [busy, setBusy] = useState(false);
  const [autopilotBusy, setAutopilotBusy] = useState(false);
  const [autopilotStageText, setAutopilotStageText] = useState<string | null>(null);
  const [extractingShorts, setExtractingShorts] = useState(false);
  const [cloningWinner, setCloningWinner] = useState(false);
  const [exploitingMode, setExploitingMode] = useState<ExploitMode | null>(null);
  const [bannerNotice, setBannerNotice] = useState<string | null>(null);
  const [bannerError, setBannerError] = useState<string | null>(null);

  useEffect(() => {
    if (!supabase) {
      setAuthReady(true);
      return;
    }

    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setAuthReady(true);
    });

    const { data: sub } = supabase.auth.onAuthStateChange((_evt, nextSession) => {
      setSession(nextSession);
    });

    return () => sub.subscription.unsubscribe();
  }, []);

  const fetchEpisodes = useCallback(async () => {
    if (!supabase || !session) return;
    try {
      const [{ data, error }, loadedStudio] = await Promise.all([
        supabase.from("episodes").select("*").order("created_at", { ascending: false }).limit(50),
        loadStudioSettingsSafe(supabase),
      ]);

      setStudioSettings(loadedStudio);
      if (error) {
        setBannerError(formatNetworkErrorAr(error, "تعذر جلب الحلقات."));
        return;
      }
      const rows = (data || []) as Episode[];
      setEpisodes(rows);
      const pb = await loadChannelPlaybookSafe(supabase, rows);
      setPlaybook(pb);
    } catch (err) {
      setBannerError(formatNetworkErrorAr(err, "تعذر الاتصال بـ Supabase."));
    }
  }, [session]);

  useEffect(() => {
    if (session) {
      void fetchEpisodes();
    }
  }, [session, fetchEpisodes]);

  const activeEpisode = useMemo(
    () => episodes.find((e) => e.id === selectedId) || null,
    [episodes, selectedId],
  );

  const activeEpisodeChildShorts = useMemo(() => {
    if (!activeEpisode || activeEpisode.platform !== "youtube") return [];
    return episodes.filter(
      (item) => item.script_json?.parentEpisodeId === activeEpisode.id,
    );
  }, [episodes, activeEpisode]);

  const hasInProgress = useMemo(() => {
    if (activeEpisode && (activeEpisode.status === "drafting" || activeEpisode.status === "rendering")) {
      return true;
    }
    return episodes.some((e) => e.status === "drafting" || e.status === "rendering");
  }, [episodes, activeEpisode]);

  useEffect(() => {
    if (!session || !hasInProgress) return;
    const id = window.setInterval(() => {
      void fetchEpisodes();
    }, 4000);
    return () => window.clearInterval(id);
  }, [session, hasInProgress, fetchEpisodes]);

  useEffect(() => {
    const sync = () => setActiveTrack(window.location.hash === "#track-b" ? "track_b" : "track_a");
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);

  const switchTrack = (next: "track_a" | "track_b") => {
    setActiveTrack(next);
    if (typeof window !== "undefined") {
      window.history.replaceState(null, "", next === "track_b" ? "#track-b" : `${window.location.pathname}${window.location.search}`);
    }
  };

  if (activeTrack === "track_b") return <TrackBStudioPage onBackToTrackA={() => switchTrack("track_a")} />;

  const trackBSwitcher = (
    <button
      type="button"
      onClick={() => switchTrack("track_b")}
      className="fixed bottom-4 left-4 z-40 h-9 px-3.5 rounded-full bg-[#111114]/95 backdrop-blur-md border border-white/[0.08] hover:border-white/[0.16] text-xs font-medium text-[#F4F4F5] shadow-xl flex items-center gap-2 cursor-pointer transition-colors"
    >
      <Film className="w-3.5 h-3.5 text-[#8A8A93]" />
      <span>Track B • الإنجليزية 16:9</span>
    </button>
  );

  if (!isSupabaseConfigured) {
    return (
      <div
        dir="rtl"
        style={{ fontFamily: "'IBM Plex Sans Arabic', system-ui, sans-serif" }}
        className="min-h-screen bg-[#09090B] text-[#F4F4F5] font-sans antialiased flex items-center justify-center p-5"
      >
        <div className="max-w-lg w-full bg-[#111114] border border-white/[0.06] rounded-xl p-6 space-y-3 text-center">
          <AlertTriangle className="w-9 h-9 text-[#8A8A93] mx-auto" />
          <h1 className="text-xl font-semibold tracking-tight">إعدادات Supabase غير مكتملة</h1>
          <p className="text-sm text-[#8A8A93] leading-relaxed">
            أضف متغيرات البيئة{" "}
            <code dir="ltr" className="text-[#F4F4F5]">
              VITE_SUPABASE_URL
            </code>{" "}
            و{" "}
            <code dir="ltr" className="text-[#F4F4F5]">
              VITE_SUPABASE_ANON_KEY
            </code>{" "}
            في Cloudflare Pages (أو ملف <code dir="ltr">.env</code> محلياً).
          </p>
        </div>
      </div>
    );
  }

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#09090B] flex items-center justify-center">
        <Loader2 className="w-7 h-7 text-[#F4F4F5] animate-spin" />
      </div>
    );
  }

  if (!session) {
    return <><LoginScreen onSuccess={() => void fetchEpisodes()} />{trackBSwitcher}</>;
  }

  const githubReady = isGitHubConfigured(githubSettings);
  const actionsUrl = getActionsUrl(githubSettings);

  const handleRunAutopilot = async () => {
    if (!supabase) return;
    setBannerError(null);
    setBannerNotice(null);
    setAutopilotBusy(true);
    setAutopilotStageText("جاري قراءة الدستور واختيار القانون الأنسب...");

    try {
      const coveredTitles = episodes.map((item) => item.title || item.user_prompt).filter(Boolean);
      const res = await fetch("/api/autopilot/produce", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          studioSettings,
          episodes: episodes.slice(0, 30),
          playbook,
          coveredTitles,
        }),
      });

      const json = await safeReadJsonResponse<{
        ok?: boolean;
        fallbackToActions?: boolean;
        plan?: {
          platform: Platform;
          production_mode: ProductionMode;
          target_duration_sec: number;
          seamless_loop: boolean;
          tone_intensity: ToneIntensity;
          theme: ThemeSelection;
          source_episode_id?: string;
          book_title_ar?: string;
          prompt: string;
          strategy_reason_ar?: string;
        };
        draft?: {
          slug: string;
          platform: Platform;
          theme: ThemeSelection;
          target_duration_sec: number;
          production_mode: ProductionMode;
          seamless_loop: boolean;
          tone_intensity: ToneIntensity;
          file_number?: number | null;
          source_episode_id?: string | null;
          book_slug: string;
          user_prompt: string;
          status: EpisodeStatus;
          title: string;
          cover_headline: string;
          caption: string;
          pinned_comment: string;
          publish_kit: PublishKit;
          episode_dna: Episode["episode_dna"];
          jury_decision: JuryDecision;
          auto_generated: boolean;
          script_json: ScriptJson;
        };
        jury_decision?: JuryDecision;
        error?: string;
      }>(res, "/api/autopilot/produce");

      if (res.ok && json.ok && json.draft) {
        const d = json.draft;
        const shouldAutoRender = Boolean(studioSettings.autopilot_auto_render && githubReady);
        setAutopilotStageText(
          shouldAutoRender
            ? "اجتمعت لجنة المحللين — جاري الإرسال للرندر السحابي..."
            : "اجتمعت لجنة المحللين — جاري حفظ المسودة...",
        );

        const inserted = await insertEpisodeWithGrowthFallback(
          supabase,
          {
            slug: d.slug,
            platform: d.platform,
            target_duration_sec: d.target_duration_sec,
            user_prompt: d.user_prompt,
            status: shouldAutoRender ? "rendering" : "script_ready",
            title: d.title,
            cover_headline: d.cover_headline,
            caption: d.caption,
            pinned_comment: d.pinned_comment,
            script_json: d.script_json,
          },
          {
            theme: d.theme === "auto" ? null : d.theme,
            book_slug: d.book_slug,
            publish_kit: d.publish_kit,
            episode_dna: d.episode_dna,
            file_number: d.file_number ?? computeNextFileNumber(episodes),
            production_mode: d.production_mode,
            seamless_loop: d.seamless_loop,
            tone_intensity: d.tone_intensity,
            source_episode_id: d.source_episode_id || null,
            jury_decision: d.jury_decision,
            auto_generated: true,
          },
        );

        setEpisodes((prev) => [inserted, ...prev]);

        if (shouldAutoRender) {
          await triggerAtharWorkflow(githubSettings, inserted.id, "render_existing_script");
          setBannerNotice(
            `⚡ أطلق الطيار الآلي الحلقة «${d.title}» (اختارت لجنة المحللين غلاف ${d.jury_decision.winning_cover_variant} بثقة ${d.jury_decision.confidence_score}%) وبدأ الرندر السحابي!`,
          );
        } else {
          setSelectedId(inserted.id);
          setTopView("workspace");
          setBannerNotice(
            `تم تجهيز المسودة «${d.title}» وقرار لجنة المحللين (ثقة ${d.jury_decision.confidence_score}%) ✓`,
          );
        }
        return;
      }

      // Clean Cloud Actions fallback if GEMINI_API_KEY is not configured in Cloudflare Pages
      if (!githubReady) {
        setTopView("settings");
        throw new Error("أضف رمز GITHUB_PAT في الإعدادات لتشغيل الطيار الآلي عبر المحرك السحابي.");
      }

      const p = json.plan;
      const targetPlatform: Platform = p?.platform || "tiktok";
      const targetPm: ProductionMode = p?.production_mode || "standard_30s";
      const targetDur = Number(p?.target_duration_sec || 28);
      const targetSlug = buildEpisodeSlug(targetPlatform);
      const nextNum = computeNextFileNumber(episodes);
      const wfMode: WorkflowMode = studioSettings.autopilot_auto_render
        ? "full_auto"
        : "generate_script_only";

      setAutopilotStageText("جاري إرسال الطيار الآلي ولجنة المحللين إلى GitHub Actions...");
      const placeholder = await insertEpisodeWithGrowthFallback(
        supabase,
        {
          slug: targetSlug,
          platform: targetPlatform,
          target_duration_sec: targetDur,
          user_prompt: p?.prompt || "autopilot",
          status: studioSettings.autopilot_auto_render ? "rendering" : "drafting",
          script_json: {
            slug: targetSlug,
            platform: targetPlatform,
            channel_handle: studioSettings.channel_handle,
            auto_generated: true,
            production_mode: targetPm,
            seamless_loop: Boolean(p?.seamless_loop),
            tone_intensity: p?.tone_intensity || "sharp",
            file_number: nextNum,
            ...(p?.source_episode_id ? { source_episode_id: p.source_episode_id } : {}),
            scenes: [],
          },
        },
        {
          file_number: nextNum,
          production_mode: targetPm,
          seamless_loop: Boolean(p?.seamless_loop),
          tone_intensity: p?.tone_intensity || "sharp",
          source_episode_id: p?.source_episode_id || null,
          auto_generated: true,
        },
      );

      setEpisodes((prev) => [placeholder, ...prev]);
      await triggerAtharWorkflow(githubSettings, placeholder.id, wfMode);
      setBannerNotice(
        "⚡ تم إطلاق الطيار الآلي في السحابة — يقوم الآن بكتابة السكربت وتشغيل لجنة المحللين والرندر تلقائياً.",
      );
    } catch (err) {
      setBannerError(formatNetworkErrorAr(err, "تعذر تشغيل الطيار الآلي."));
    } finally {
      setAutopilotBusy(false);
      setAutopilotStageText(null);
    }
  };

  const handleCreateEpisode = async (payload: {
    platform: Platform;
    theme: ThemeSelection;
    targetDurationSec: number;
    userPrompt: string;
    mode: WorkflowMode;
    productionMode?: ProductionMode;
    seamlessLoop?: boolean;
    toneIntensity?: ToneIntensity;
    cliffhangerEnabled?: boolean;
    cliffhangerRefFile?: number | null;
  }) => {
    if (!supabase) return;
    setBannerError(null);
    setBannerNotice(null);
    if (!githubReady) {
      setTopView("settings");
      setBannerError("يرجى حفظ رمز GITHUB_PAT في الإعدادات أولاً قبل التشغيل.");
      return;
    }

    setBusy(true);
    try {
      const slug = buildEpisodeSlug(payload.platform);
      const initialStatus: EpisodeStatus =
        payload.mode === "generate_script_only" ? "drafting" : "rendering";
      const nextFileNumber = computeNextFileNumber(episodes);
      const resolvedPm: ProductionMode =
        payload.productionMode ||
        (payload.platform === "youtube"
          ? "youtube_long"
          : payload.targetDurationSec <= 18
            ? "loop_shock_15s"
            : "standard_30s");
      const resolvedLoop =
        payload.platform !== "youtube" && payload.seamlessLoop !== false;
      const resolvedTone: ToneIntensity =
        payload.toneIntensity ||
        studioSettings.analytics_config?.preferred_tone ||
        (payload.platform === "tiktok" ? "sharp" : "balanced");

      const scriptSkeleton: ScriptJson = {
        slug,
        channel_handle: studioSettings.channel_handle,
        themeMode: payload.theme === "auto" ? "auto" : "manual",
        ...(payload.theme !== "auto" ? { theme: payload.theme } : {}),
        production_mode: resolvedPm,
        seamless_loop: resolvedLoop,
        tone_intensity: resolvedTone,
        file_number: nextFileNumber,
        ...(payload.cliffhangerEnabled ? { cliffhangerEnabled: true } : {}),
        ...(payload.cliffhangerRefFile ? { cliffhanger_ref_file: payload.cliffhangerRefFile } : {}),
        scenes: [],
      };

      const newEp = await insertEpisodeWithGrowthFallback(
        supabase,
        {
          slug,
          platform: payload.platform,
          target_duration_sec: payload.targetDurationSec,
          user_prompt: payload.userPrompt,
          status: initialStatus,
          script_json: scriptSkeleton,
        },
        {
          file_number: nextFileNumber,
          production_mode: resolvedPm,
          seamless_loop: resolvedLoop,
          tone_intensity: resolvedTone,
          ...(payload.cliffhangerRefFile ? { cliffhanger_ref_file: payload.cliffhangerRefFile } : {}),
          auto_generated: false,
        },
      );
      setEpisodes((prev) => [newEp, ...prev]);
      setSelectedId(newEp.id);
      setTopView("workspace");

      try {
        await triggerAtharWorkflow(githubSettings, newEp.id, payload.mode);
      } catch (ghErr) {
        const msg = formatNetworkErrorAr(ghErr, "فشل تشغيل GitHub Actions");
        await supabase
          .from("episodes")
          .update({ status: "failed", error_log: msg })
          .eq("id", newEp.id);
        await fetchEpisodes();
        throw new Error(msg);
      }
    } catch (err) {
      setBannerError(formatNetworkErrorAr(err, "حدث خطأ غير متوقع"));
    } finally {
      setBusy(false);
    }
  };

  const handleSaveDraft = async (
    episodeId: string,
    patch: {
      title: string;
      cover_headline: string;
      caption: string;
      pinned_comment: string;
      script_json: ScriptJson;
    },
  ) => {
    if (!supabase) return;
    setBusy(true);
    setBannerError(null);
    try {
      const { error } = await supabase
        .from("episodes")
        .update({
          ...patch,
          status: "script_ready",
          error_log: null,
        })
        .eq("id", episodeId);
      if (error) throw error;
      await fetchEpisodes();
    } catch (err) {
      setBannerError(formatNetworkErrorAr(err, "تعذر حفظ المسودة"));
    } finally {
      setBusy(false);
    }
  };

  const handleApproveAndRender = async (
    episodeId: string,
    patch: {
      title: string;
      cover_headline: string;
      caption: string;
      pinned_comment: string;
      script_json: ScriptJson;
    },
  ) => {
    if (!supabase) return;
    setBannerError(null);
    if (!githubReady) {
      setTopView("settings");
      setBannerError("يرجى حفظ رمز GITHUB_PAT في الإعدادات أولاً.");
      return;
    }

    setBusy(true);
    try {
      const { error } = await supabase
        .from("episodes")
        .update({
          ...patch,
          status: "rendering",
          error_log: null,
        })
        .eq("id", episodeId);
      if (error) throw error;
      await fetchEpisodes();

      try {
        await triggerAtharWorkflow(githubSettings, episodeId, "render_existing_script");
      } catch (ghErr) {
        const msg = formatNetworkErrorAr(ghErr, "فشل تشغيل GitHub Actions");
        await supabase
          .from("episodes")
          .update({ status: "failed", error_log: msg })
          .eq("id", episodeId);
        await fetchEpisodes();
        throw new Error(msg);
      }
    } catch (err) {
      setBannerError(formatNetworkErrorAr(err, "تعذر بدء الرندر"));
    } finally {
      setBusy(false);
    }
  };

  const handleRetryEpisode = async (ep: Episode) => {
    if (!supabase) return;
    setBannerError(null);
    setBannerNotice(null);
    if (!githubReady) {
      setTopView("settings");
      return;
    }
    setBusy(true);
    try {
      const hasScenes = Boolean(ep.script_json?.scenes?.length);
      const mode: WorkflowMode = hasScenes ? "render_existing_script" : "full_auto";
      await supabase
        .from("episodes")
        .update({ status: "rendering", error_log: null })
        .eq("id", ep.id);
      await fetchEpisodes();
      await triggerAtharWorkflow(githubSettings, ep.id, mode);
    } catch (err) {
      const msg = formatNetworkErrorAr(err, "فشل إعادة التشغيل");
      setBannerError(msg);
      await supabase.from("episodes").update({ status: "failed", error_log: msg }).eq("id", ep.id);
      await fetchEpisodes();
    } finally {
      setBusy(false);
    }
  };

  const handleExtractThreeShorts = async (youtubeEp: Episode) => {
    if (!supabase || youtubeEp.platform !== "youtube") return;
    setBannerError(null);
    setBannerNotice(null);
    setExtractingShorts(true);

    try {
      type ExtractedShortPayload = {
        slug: string;
        platform: "tiktok";
        theme: string;
        target_duration_sec: number;
        user_prompt: string;
        status: "script_ready";
        title: string;
        cover_headline: string;
        caption: string;
        pinned_comment: string;
        publish_kit: PublishKit;
        script_json: ScriptJson;
      };

      let edgeShorts: ExtractedShortPayload[] | null = null;
      try {
        const edgeRes = await fetch("/api/extract-shorts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            episode: youtubeEp,
            channelHandle: studioSettings.channel_handle,
          }),
        });
        if (edgeRes.ok) {
          const edgeJson = await safeReadJsonResponse<{
            ok?: boolean;
            shorts?: ExtractedShortPayload[];
          }>(edgeRes, "/api/extract-shorts");
          if (edgeJson.ok && Array.isArray(edgeJson.shorts) && edgeJson.shorts.length > 0) {
            edgeShorts = edgeJson.shorts;
          }
        }
      } catch {
        // fallback cleanly
      }

      if (edgeShorts && edgeShorts.length > 0) {
        const insertPayloads = edgeShorts.map((item) => ({
          slug: item.slug,
          platform: "tiktok" as const,
          target_duration_sec: item.target_duration_sec || 28,
          user_prompt: item.user_prompt,
          status: "script_ready" as const,
          title: item.title,
          cover_headline: item.cover_headline,
          caption: item.caption,
          pinned_comment: item.pinned_comment,
          script_json: item.script_json,
        }));

        const { data: created, error: insertErr } = await supabase
          .from("episodes")
          .insert(insertPayloads)
          .select("*");

        if (insertErr) throw insertErr;
        await fetchEpisodes();
        if (created && created.length > 0) {
          setSelectedId((created[0] as Episode).id);
          setTopView("workspace");
        }
        setBannerNotice("تم استخراج 3 مقاطع تيك توك/شورتس جاهزة للمراجعة ✓");
        return;
      }

      if (!githubReady) {
        setTopView("settings");
        setBannerError("يرجى حفظ رمز GITHUB_PAT في الإعدادات أولاً.");
        return;
      }

      const inheritedTheme = youtubeEp.theme || youtubeEp.script_json?.theme || "power";
      const parentTitle = youtubeEp.title || youtubeEp.script_json?.title || youtubeEp.slug;
      const placeholders = [1, 2, 3].map((idx) => {
        const shortSlug = `${buildEpisodeSlug("tiktok")}-${idx}`;
        return {
          slug: shortSlug,
          platform: "tiktok" as const,
          target_duration_sec: 28,
          user_prompt: `مقطع قصير (${idx}/3) مستخرج من: ${parentTitle}`,
          status: "drafting" as const,
          title: `مقطع #${idx} — جاري الاستخراج...`,
          script_json: {
            slug: shortSlug,
            channel_handle: studioSettings.channel_handle,
            theme: inheritedTheme,
            parentEpisodeId: youtubeEp.id,
            extractIndex: idx,
            scenes: [],
          },
        };
      });

      const { data: insertedDrafts, error: draftErr } = await supabase
        .from("episodes")
        .insert(placeholders)
        .select("*");

      if (draftErr || !insertedDrafts || insertedDrafts.length === 0) {
        throw draftErr || new Error("تعذر إنشاء مسودات المقاطع القصيرة");
      }

      const createdRows = insertedDrafts as Episode[];
      const childIds = createdRows.map((row) => row.id);
      setEpisodes((prev) => [...createdRows, ...prev]);

      await triggerAtharWorkflow(githubSettings, youtubeEp.id, "extract_shorts", childIds);
      setBannerNotice("تم بدء استخراج 3 مقاطع قصيرة عبر المخرج السحابي ✓");
    } catch (err) {
      setBannerError(formatNetworkErrorAr(err, "تعذر استخراج المقاطع القصيرة."));
    } finally {
      setExtractingShorts(false);
    }
  };

  const handleDeleteEpisode = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!supabase) return;
    try {
      const { error } = await supabase.from("episodes").delete().eq("id", id);
      if (error) {
        setBannerError(formatNetworkErrorAr(error, "تعذر حذف الحلقة."));
        return;
      }
      setEpisodes((prev) => prev.filter((item) => item.id !== id));
      if (selectedId === id) {
        setSelectedId(null);
        setTopView("archive");
      }
    } catch (err) {
      setBannerError(formatNetworkErrorAr(err, "تعذر حذف الحلقة."));
    }
  };

  const handleSaveMediaSelections = async (episodeId: string, nextScript: ScriptJson) => {
    if (!supabase) return;
    setBusy(true);
    setBannerError(null);
    try {
      const { error } = await supabase
        .from("episodes")
        .update({ script_json: nextScript })
        .eq("id", episodeId);
      if (error) throw error;
      await fetchEpisodes();
    } catch (err) {
      setBannerError(formatNetworkErrorAr(err, "تعذر حفظ اختيارات الصور."));
    } finally {
      setBusy(false);
    }
  };

  const handleRenderWithMedia = async (episodeId: string, nextScript: ScriptJson) => {
    if (!supabase) return;
    if (!githubReady) {
      setTopView("settings");
      setBannerError("يرجى حفظ رمز GITHUB_PAT في الإعدادات أولاً.");
      return;
    }
    setBusy(true);
    setBannerError(null);
    try {
      const { error } = await supabase
        .from("episodes")
        .update({ script_json: nextScript, status: "rendering", error_log: null })
        .eq("id", episodeId);
      if (error) throw error;
      await fetchEpisodes();
      await triggerAtharWorkflow(githubSettings, episodeId, "render_existing_script");
    } catch (err) {
      const msg = formatNetworkErrorAr(err, "تعذر بدء الرندر بعد اختيار الصور.");
      setBannerError(msg);
      await supabase.from("episodes").update({ status: "failed", error_log: msg }).eq("id", episodeId);
      await fetchEpisodes();
    } finally {
      setBusy(false);
    }
  };

  const handleTriggerForensicWorkflow = async (
    mode: "analyze_analytics" | "run_forensic" | "clone_winner",
    ep: Episode,
    extraParam?: string,
  ) => {
    if (!githubReady) {
      setTopView("settings");
      throw new Error("يرجى حفظ رمز GITHUB_PAT في الإعدادات أولاً.");
    }
    await triggerAtharWorkflow(
      githubSettings,
      ep.id,
      mode,
      extraParam ? [extraParam] : undefined,
    );
  };

  const handleCloneWinnerEdge = async (ep: Episode): Promise<ClonedWinnerIdea[] | null> => {
    setCloningWinner(true);
    setBannerError(null);
    try {
      const coveredTitles = episodes.map((item) => item.title || item.user_prompt).filter(Boolean);
      const res = await fetch("/api/clone-winner", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          episode: ep,
          playbook,
          coveredTitles,
          channelHandle: studioSettings.channel_handle,
        }),
      });
      if (res.ok) {
        const json = await safeReadJsonResponse<{ ok?: boolean; ideas?: ClonedWinnerIdea[] }>(
          res,
          "/api/clone-winner",
        );
        if (json.ok && Array.isArray(json.ideas) && json.ideas.length > 0) {
          if (supabase) {
            const nextScript: ScriptJson = {
              ...(ep.script_json || { slug: ep.slug, scenes: [] }),
              cloned_ideas: json.ideas,
            };
            await supabase.from("episodes").update({ script_json: nextScript }).eq("id", ep.id);
            await fetchEpisodes();
          }
          setBannerNotice("تم توليد 3 أفكار جديدة بنفس وصفة هذا الفيديو الفائز ✓");
          return json.ideas;
        }
      }

      await handleTriggerForensicWorkflow("clone_winner", ep);
      setBannerNotice("تم إرسال طلب استنساخ وصفة النجاح عبر المحرك السحابي ✓");
      return null;
    } catch (err) {
      setBannerError(formatNetworkErrorAr(err, "تعذر توليد أفكار مستنسخة."));
      return null;
    } finally {
      setCloningWinner(false);
    }
  };

  const handleStartIdeaProduction = async (idea: ClonedWinnerIdea) => {
    const themeChoice: ThemeSelection =
      idea.theme === "power" || idea.theme === "mind" || idea.theme === "habits"
        ? idea.theme
        : "auto";
    await handleCreateEpisode({
      platform: idea.platform === "youtube" ? "youtube" : "tiktok",
      theme: themeChoice,
      targetDurationSec: Number(idea.target_duration_sec || 28),
      userPrompt: `${idea.title}\n${idea.book_suggestion}\n${idea.prompt_payload}`,
      mode: "generate_script_only",
    });
  };

  const handleExploitWinner = async (winnerEp: Episode, mode: ExploitMode) => {
    if (!supabase) return;
    setExploitingMode(mode);
    setBannerError(null);
    setBannerNotice(null);
    try {
      const nextFileNumber = computeNextFileNumber(episodes);
      const coveredTitles = episodes.map((item) => item.title || item.user_prompt).filter(Boolean);
      const res = await fetch("/api/exploit-winner", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          episode: winnerEp,
          exploitMode: mode,
          nextFileNumber,
          playbook,
          coveredTitles,
          channelHandle: studioSettings.channel_handle,
        }),
      });

      if (res.ok) {
        const json = await safeReadJsonResponse<{
          ok?: boolean;
          draft?: {
            slug: string;
            platform: Platform;
            theme: ThemeSelection;
            target_duration_sec: number;
            production_mode: ProductionMode;
            seamless_loop: boolean;
            tone_intensity: ToneIntensity;
            file_number?: number | null;
            cliffhanger_ref_file?: number | null;
            source_episode_id?: string | null;
            book_slug: string;
            user_prompt: string;
            status: EpisodeStatus;
            title: string;
            cover_headline: string;
            caption: string;
            pinned_comment: string;
            publish_kit: PublishKit;
            episode_dna: Episode["episode_dna"];
            script_json: ScriptJson;
          };
        }>(res, "/api/exploit-winner");
        if (json.ok && json.draft) {
          const d = json.draft;
          const insertedEp = await insertEpisodeWithGrowthFallback(
            supabase,
            {
              slug: d.slug,
              platform: d.platform,
              target_duration_sec: d.target_duration_sec,
              user_prompt: d.user_prompt,
              status: d.status,
              title: d.title,
              cover_headline: d.cover_headline,
              caption: d.caption,
              pinned_comment: d.pinned_comment,
              script_json: d.script_json,
            },
            {
              theme: d.theme,
              book_slug: d.book_slug,
              publish_kit: d.publish_kit,
              episode_dna: d.episode_dna,
              file_number: d.file_number ?? nextFileNumber,
              production_mode: d.production_mode,
              seamless_loop: d.seamless_loop,
              tone_intensity: d.tone_intensity,
              cliffhanger_ref_file: d.cliffhanger_ref_file ?? null,
              source_episode_id: d.source_episode_id ?? winnerEp.id,
            },
          );
          setEpisodes((prev) => [insertedEp, ...prev]);
          setSelectedId(insertedEp.id);
          setTopView("workspace");
          setBannerNotice("تم توليد مسودة استثمار الفائز ✓");
          return;
        }
      }

      if (!githubReady) {
        setTopView("settings");
        throw new Error("يرجى حفظ رمز GITHUB_PAT في الإعدادات أولاً.");
      }

      const isPromote = mode === "promote_youtube";
      const winnerPm =
        winnerEp.production_mode || winnerEp.script_json?.production_mode || "standard_30s";
      const targetPm: ProductionMode = isPromote
        ? "youtube_long"
        : winnerPm === "loop_shock_15s"
          ? "loop_shock_15s"
          : "standard_30s";
      const targetPlatform: Platform = isPromote ? "youtube" : "tiktok";
      const targetDuration = isPromote ? 300 : targetPm === "loop_shock_15s" ? 15 : 28;
      const targetLoop = !isPromote;
      const winnerFileNum = resolveFileNumber(winnerEp);
      const cliffRef = mode === "part2" || isPromote ? winnerFileNum : null;
      const placeholderSlug = buildEpisodeSlug(targetPlatform);
      const placeholderPrompt =
        mode === "promote_youtube"
          ? `ترقية يوتيوب 5 دقائق من: ${winnerEp.title || winnerEp.user_prompt}`
          : mode === "part2"
            ? `الجزء الثاني من ${formatDossierBadge(winnerFileNum) || winnerEp.title || winnerEp.slug}`
            : `إعادة تدوير أشرس من: ${winnerEp.title || winnerEp.user_prompt}`;

      const placeholderEp = await insertEpisodeWithGrowthFallback(
        supabase,
        {
          slug: placeholderSlug,
          platform: targetPlatform,
          target_duration_sec: targetDuration,
          user_prompt: placeholderPrompt,
          status: "drafting",
          script_json: {
            slug: placeholderSlug,
            channel_handle: studioSettings.channel_handle,
            platform: targetPlatform,
            production_mode: targetPm,
            seamless_loop: targetLoop,
            tone_intensity: "sharp",
            file_number: nextFileNumber,
            ...(cliffRef ? { cliffhanger_ref_file: cliffRef } : {}),
            source_episode_id: winnerEp.id,
            scenes: [],
          },
        },
        {
          file_number: nextFileNumber,
          production_mode: targetPm,
          seamless_loop: targetLoop,
          tone_intensity: "sharp",
          ...(cliffRef ? { cliffhanger_ref_file: cliffRef } : {}),
          source_episode_id: winnerEp.id,
        },
      );

      setEpisodes((prev) => [placeholderEp, ...prev]);
      setSelectedId(placeholderEp.id);
      setTopView("workspace");
      await triggerAtharWorkflow(githubSettings, winnerEp.id, "exploit_winner", [
        `${mode}:${placeholderEp.id}`,
      ]);
      setBannerNotice("تم إرسال استثمار الفائز للمحرك السحابي ✓");
    } catch (err) {
      setBannerError(formatNetworkErrorAr(err, "تعذّر تشغيل استثمار الفائز."));
    } finally {
      setExploitingMode(null);
    }
  };

  const handleSignOut = async () => {
    if (!supabase) return;
    await supabase.auth.signOut();
  };

  const navItems: Array<{ id: Exclude<TopView, "workspace">; label: string; icon: React.ReactNode; alert?: boolean }> = [
    { id: "home", label: "غرفة القيادة", icon: <Zap className="w-3.5 h-3.5" /> },
    { id: "archive", label: `المجلدات والأرشيف (${episodes.length})`, icon: <FolderOpen className="w-3.5 h-3.5" /> },
    { id: "analytics", label: "التحليلات ودستور القناة", icon: <BarChart3 className="w-3.5 h-3.5" /> },
    { id: "settings", label: githubReady ? "الإعدادات" : "أضف PAT", icon: <Settings className="w-3.5 h-3.5" />, alert: !githubReady },
  ];

  return (
    <div
      dir="rtl"
      style={{ fontFamily: "'IBM Plex Sans Arabic', system-ui, sans-serif" }}
      className="min-h-screen bg-[#09090B] text-[#F4F4F5] font-sans antialiased pb-20"
    >
      {/* Unified Minimalist Studio Top Navigation */}
      <header className="sticky top-0 z-30 bg-[#09090B]/90 backdrop-blur-md border-b border-white/[0.06]">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => {
                setTopView("home");
                setSelectedId(null);
              }}
              className="flex items-center cursor-pointer"
            >
              <span className="font-accent text-2xl font-bold text-[#F4F4F5] leading-none">
                أَثَر
              </span>
            </button>

            <span className="hidden sm:inline-block h-4 w-px bg-white/[0.08]" />

            <button
              type="button"
              onClick={() => switchTrack("track_b")}
              className="h-7 px-2.5 rounded-full bg-white/[0.04] border border-white/[0.06] hover:bg-white/[0.08] hover:border-white/[0.14] text-[11px] font-medium text-[#8A8A93] hover:text-[#F4F4F5] inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors"
            >
              <Film className="w-3 h-3" />
              <span className="hidden sm:inline">Track B • الإنجليزية 16:9</span>
              <span className="sm:hidden">Track B</span>
            </button>
          </div>

          <nav className="flex items-center gap-1 sm:gap-2 overflow-x-auto h-full">
            {navItems.map((nav) => {
              const isActive =
                topView === nav.id || (nav.id === "archive" && topView === "workspace");
              return (
                <button
                  key={nav.id}
                  type="button"
                  onClick={() => {
                    setTopView(nav.id);
                    setSelectedId(null);
                  }}
                  className={`relative h-14 px-2.5 text-xs font-medium inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors ${
                    nav.alert && !isActive
                      ? "text-red-300/90 hover:text-red-200"
                      : isActive
                        ? "text-[#F4F4F5]"
                        : "text-[#8A8A93] hover:text-[#F4F4F5]"
                  }`}
                >
                  <span className="opacity-80">{nav.icon}</span>
                  <span className={nav.id === "home" ? "inline" : "hidden sm:inline"}>
                    {nav.label}
                  </span>
                  {nav.alert && !isActive ? (
                    <span className="w-1.5 h-1.5 rounded-full bg-red-400/90 shrink-0" />
                  ) : null}
                  {isActive ? (
                    <span className="absolute bottom-0 inset-x-1.5 h-[1.5px] rounded-full bg-[#F4F4F5]" />
                  ) : null}
                </button>
              );
            })}
          </nav>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 sm:px-6 pt-8 sm:pt-10 space-y-8">
        {bannerNotice ? (
          <div className="p-3.5 rounded-xl bg-emerald-500/[0.08] border border-emerald-500/20 text-xs sm:text-sm text-emerald-200/90 flex items-center justify-between gap-3">
            <span>{bannerNotice}</span>
            <button
              type="button"
              onClick={() => setBannerNotice(null)}
              className="text-xs text-[#8A8A93] hover:text-[#F4F4F5] font-medium cursor-pointer shrink-0 transition-colors"
            >
              إخفاء
            </button>
          </div>
        ) : null}

        {bannerError ? (
          <div className="p-3.5 rounded-xl bg-red-500/[0.08] border border-red-500/20 text-xs sm:text-sm text-red-200/90 flex items-center justify-between gap-3">
            <span>{bannerError}</span>
            <button
              type="button"
              onClick={() => setBannerError(null)}
              className="text-xs text-[#8A8A93] hover:text-[#F4F4F5] font-medium cursor-pointer shrink-0 transition-colors"
            >
              إخفاء
            </button>
          </div>
        ) : null}

        {topView === "archive" ? (
          <FactoryLibraryView
            episodes={episodes}
            onSelectEpisode={(ep) => {
              deriveBookFolderInfo(ep);
              setSelectedId(ep.id);
              setTopView("workspace");
            }}
            onDeleteEpisode={(id, e) => void handleDeleteEpisode(id, e)}
            onCreateNew={() => setTopView("home")}
            onCreateLoopShock={() => setTopView("home")}
          />
        ) : topView === "analytics" ? (
          <AnalyticsAndPlaybookView
            episodes={episodes}
            playbook={playbook}
            studioSettings={studioSettings}
            onRefreshEpisodes={fetchEpisodes}
            onSelectEpisode={(id) => {
              setSelectedId(id);
              setTopView("workspace");
            }}
          />
        ) : topView === "settings" ? (
          <SettingsView
            githubSettings={githubSettings}
            studioSettings={studioSettings}
            userEmail={session.user.email}
            onSaveGitHub={setGithubSettings}
            onSaveStudio={setStudioSettings}
            onSignOut={() => void handleSignOut()}
          />
        ) : topView === "workspace" && activeEpisode ? (
          <EpisodeFolderWorkspace
            episode={activeEpisode}
            allEpisodes={episodes}
            playbook={playbook}
            channelHandle={studioSettings.channel_handle}
            actionsUrl={actionsUrl}
            busy={busy}
            extractingShorts={extractingShorts}
            cloningWinner={cloningWinner}
            exploitingMode={exploitingMode}
            childShorts={activeEpisodeChildShorts}
            onBackToLibrary={() => {
              setTopView("archive");
              setSelectedId(null);
            }}
            onRefresh={fetchEpisodes}
            onSaveDraft={(patch) => handleSaveDraft(activeEpisode.id, patch)}
            onApproveAndRender={(patch) => handleApproveAndRender(activeEpisode.id, patch)}
            onSaveMediaSelections={(nextScript) =>
              handleSaveMediaSelections(activeEpisode.id, nextScript)
            }
            onRenderWithMedia={(nextScript) =>
              handleRenderWithMedia(activeEpisode.id, nextScript)
            }
            onRetryRender={() => handleRetryEpisode(activeEpisode)}
            onExtractShorts={() => handleExtractThreeShorts(activeEpisode)}
            onSelectEpisode={(id) => {
              setSelectedId(id);
              setTopView("workspace");
            }}
            onTriggerForensicWorkflow={handleTriggerForensicWorkflow}
            onCloneWinnerEdge={handleCloneWinnerEdge}
            onStartIdeaProduction={handleStartIdeaProduction}
            onExploitWinner={handleExploitWinner}
          />
        ) : (
          <CommandCenterHome
            episodes={episodes}
            playbook={playbook}
            studioSettings={studioSettings}
            githubReady={githubReady}
            autopilotBusy={autopilotBusy}
            autopilotStageText={autopilotStageText}
            customSubmitting={busy}
            onRunAutopilot={handleRunAutopilot}
            onSubmitCustomEpisode={handleCreateEpisode}
            onSelectEpisode={(ep) => {
              setSelectedId(ep.id);
              setTopView("workspace");
            }}
            onOpenArchive={() => setTopView("archive")}
            onOpenSettings={() => setTopView("settings")}
          />
        )}
      </main>
    </div>
  );
};

export default App;
