import React, { useCallback, useEffect, useMemo, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import {
  AlertTriangle,
  Brain,
  FolderOpen,
  Loader2,
  PlusCircle,
  Settings,
} from "lucide-react";
import { ChannelPlaybookView } from "./components/ChannelPlaybookView";
import { CreateEpisodeForm } from "./components/CreateEpisodeForm";
import { EpisodeFolderWorkspace } from "./components/EpisodeFolderWorkspace";
import { FactoryLibraryView } from "./components/FactoryLibraryView";
import { LoginScreen } from "./components/LoginScreen";
import { SettingsDrawer } from "./components/SettingsDrawer";
import { buildEpisodeSlug, formatNetworkErrorAr } from "./lib/arabic";
import {
  computeNextFileNumber,
  deriveBookFolderInfo,
  formatDossierBadge,
  insertEpisodeWithGrowthFallback,
  loadChannelPlaybookSafe,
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
  Platform,
  ProductionMode,
  PublishKit,
  ScriptJson,
  ThemeSelection,
  ToneIntensity,
  WorkflowMode,
} from "./types";

type TopView = "library" | "create" | "playbook" | "workspace";

export const App: React.FC = () => {
  const [session, setSession] = useState<Session | null>(null);
  const [authReady, setAuthReady] = useState(false);

  const [githubSettings, setGithubSettings] = useState<GitHubSettings>(() =>
    loadGitHubSettings(),
  );
  const [settingsOpen, setSettingsOpen] = useState(false);

  const [episodes, setEpisodes] = useState<Episode[]>([]);
  const [playbook, setPlaybook] = useState<ChannelPlaybook | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [topView, setTopView] = useState<TopView>("library");

  const [busy, setBusy] = useState(false);
  const [extractingShorts, setExtractingShorts] = useState(false);
  const [cloningWinner, setCloningWinner] = useState(false);
  const [exploitingMode, setExploitingMode] = useState<ExploitMode | null>(null);
  const [createInitialMode, setCreateInitialMode] = useState<ProductionMode>("standard_30s");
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
      const { data, error } = await supabase
        .from("episodes")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(25);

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

  // Auto-poll Supabase every 4 seconds while any drafting/rendering episode is active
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

  if (!isSupabaseConfigured) {
    return (
      <div className="min-h-screen bg-[#0A0A0A] text-[#F3EFE6] flex items-center justify-center p-5">
        <div className="max-w-lg w-full bg-[#141311] border border-[#C99A2E]/40 rounded-2xl p-6 space-y-3 text-center">
          <AlertTriangle className="w-10 h-10 text-[#C99A2E] mx-auto" />
          <h1 className="font-display text-2xl font-bold">إعدادات Supabase غير مكتملة</h1>
          <p className="text-sm text-[#A3A3A3] leading-relaxed">
            أضف متغيرات البيئة{" "}
            <code dir="ltr" className="text-[#C99A2E]">
              VITE_SUPABASE_URL
            </code>{" "}
            و{" "}
            <code dir="ltr" className="text-[#C99A2E]">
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
      <div className="min-h-screen bg-[#0A0A0A] flex items-center justify-center">
        <Loader2 className="w-8 h-8 text-[#C99A2E] animate-spin" />
      </div>
    );
  }

  if (!session) {
    return <LoginScreen onSuccess={() => void fetchEpisodes()} />;
  }

  const githubReady = isGitHubConfigured(githubSettings);
  const actionsUrl = getActionsUrl(githubSettings);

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
      setSettingsOpen(true);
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
        payload.platform !== "youtube" &&
        (resolvedPm === "loop_shock_15s" || Boolean(payload.seamlessLoop));
      const resolvedTone: ToneIntensity =
        payload.toneIntensity || (payload.platform === "tiktok" ? "sharp" : "balanced");

      const scriptSkeleton: ScriptJson = {
        slug,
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
      setSettingsOpen(true);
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
      setSettingsOpen(true);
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

      // Try direct Cloudflare Pages Function first if GEMINI_API_KEY is configured on edge runtime
      let edgeShorts: ExtractedShortPayload[] | null = null;

      try {
        const edgeRes = await fetch("/api/extract-shorts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ episode: youtubeEp }),
        });
        if (edgeRes.ok) {
          const edgeJson = (await edgeRes.json()) as {
            ok?: boolean;
            shorts?: ExtractedShortPayload[];
          };
          if (edgeJson.ok && Array.isArray(edgeJson.shorts) && edgeJson.shorts.length > 0) {
            edgeShorts = edgeJson.shorts;
          }
        }
      } catch {
        // Ignore network/404 in dev preview and route cleanly to GitHub Actions workflow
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
        setBannerNotice("تم استخراج 3 مقاطع تيك توك/شورتس جاهزة للمراجعة والاعتماد ✓");
        return;
      }

      // Standard GitHub Actions backend workflow using repository GEMINI_API_KEY secret
      if (!githubReady) {
        setSettingsOpen(true);
        setBannerError("يرجى حفظ رمز GITHUB_PAT في الإعدادات أولاً لاستخراج المقاطع سحابياً.");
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
        throw draftErr || new Error("تعذر إنشاء مسودات المقاطع القصيرة في Supabase");
      }

      const createdRows = insertedDrafts as Episode[];
      const childIds = createdRows.map((row) => row.id);
      setEpisodes((prev) => [...createdRows, ...prev]);

      try {
        await triggerAtharWorkflow(githubSettings, youtubeEp.id, "extract_shorts", childIds);
        setBannerNotice(
          "تم بدء استخراج 3 مقاطع قصيرة عبر المخرج السحابي — ستظهر في شريط الحلقات خلال ثوانٍ للمراجعة والرندر ✓",
        );
      } catch (ghErr) {
        const msg = formatNetworkErrorAr(ghErr, "فشل تشغيل مهمة استخراج المقاطع");
        await supabase
          .from("episodes")
          .update({ status: "failed", error_log: msg })
          .in("id", childIds);
        await fetchEpisodes();
        throw new Error(msg);
      }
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
        setTopView("library");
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
      setSettingsOpen(true);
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
      setSettingsOpen(true);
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
        }),
      });
      if (res.ok) {
        const json = (await res.json()) as { ok?: boolean; ideas?: ClonedWinnerIdea[] };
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
      setBannerNotice(
        "تم إرسال طلب استنساخ وصفة النجاح عبر المحرك السحابي — أعد التحديث خلال ثوانٍ لعرض الأفكار.",
      );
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
        }),
      });

      if (res.ok) {
        const json = (await res.json()) as {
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
        };
        if (json.ok && json.draft) {
          const d = json.draft;
          const insertedEp = await insertEpisodeWithGrowthFallback(
            supabase,
            {
              slug: d.slug,
              platform: d.platform,
              target_duration_sec: d.target_duration_sec,
              user_prompt: d.user_prompt,
              status: "script_ready",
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
          const label =
            mode === "promote_youtube"
              ? "ترقية إلى حلقة يوتيوب 5 دقائق ✓"
              : mode === "part2"
                ? "الجزء الثاني المرتبط تسلسلياً ✓"
                : "نسخة إعادة التدوير بزاوية أشرس ✓";
          setBannerNotice(`تم توليد مسودة: ${label}`);
          return;
        }
      }

      if (!githubReady) {
        setSettingsOpen(true);
        throw new Error("يرجى حفظ رمز GITHUB_PAT في الإعدادات أولاً لتوليد مسودة الاستنزاف.");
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
      const targetLoop =
        !isPromote &&
        (targetPm === "loop_shock_15s" ||
          Boolean(winnerEp.seamless_loop || winnerEp.script_json?.seamless_loop));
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
      setBannerNotice("تم إرسال سلاح استنزاف الفائز للمحرك السحابي — جاري تجهيز المسودة تلقائياً.");
    } catch (err) {
      setBannerError(formatNetworkErrorAr(err, "تعذّر تشغيل سلاح استنزاف الفائز."));
    } finally {
      setExploitingMode(null);
    }
  };

  const handleSignOut = async () => {
    if (!supabase) return;
    await supabase.auth.signOut();
    setSettingsOpen(false);
  };

  return (
    <div className="min-h-screen bg-[#0A0A0A] text-[#F3EFE6] pb-16">
      {/* Top Studio Header */}
      <header className="sticky top-0 z-30 bg-[#0A0A0A]/90 backdrop-blur-md border-b border-[#C99A2E]/25">
        <div className="max-w-6xl mx-auto px-4 h-16 flex items-center justify-between gap-2 sm:gap-3">
          <button
            type="button"
            onClick={() => {
              setTopView("library");
              setSelectedId(null);
            }}
            className="flex items-center gap-3 cursor-pointer"
          >
            <span className="font-accent text-3xl font-bold text-[#F3EFE6] leading-none">
              أَثَر
            </span>
            <span className="hidden md:inline-block h-5 w-px bg-[#C99A2E]/35" />
            <span className="hidden md:inline-block text-xs text-[#C99A2E] font-semibold">
              مصنع المحتوى الذكي
            </span>
          </button>

          <div className="flex items-center gap-1.5 sm:gap-2 overflow-x-auto">
            <button
              type="button"
              onClick={() => {
                setTopView("library");
                setSelectedId(null);
              }}
              className={`h-9 sm:h-10 px-3 rounded-xl border text-xs font-bold flex items-center gap-1.5 shrink-0 cursor-pointer ${
                topView === "library" || topView === "workspace"
                  ? "bg-[#C99A2E]/20 border-[#C99A2E] text-[#C99A2E]"
                  : "bg-[#141311] border-white/10 text-[#F3EFE6]/85"
              }`}
            >
              <FolderOpen className="w-4 h-4" />
              <span className="hidden sm:inline">المجلدات ({episodes.length})</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setTopView("playbook");
                setSelectedId(null);
              }}
              className={`h-9 sm:h-10 px-3 rounded-xl border text-xs font-bold flex items-center gap-1.5 shrink-0 cursor-pointer ${
                topView === "playbook"
                  ? "bg-[#C99A2E]/20 border-[#C99A2E] text-[#C99A2E]"
                  : "bg-[#141311] border-white/10 text-[#F3EFE6]/85"
              }`}
            >
              <Brain className="w-4 h-4 text-[#C99A2E]" />
              <span className="hidden sm:inline">ذاكرة التعلّم</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setCreateInitialMode("standard_30s");
                setTopView("create");
                setSelectedId(null);
              }}
              className="h-9 sm:h-10 px-3.5 rounded-xl bg-[#C99A2E] text-[#0A0A0A] font-extrabold text-xs sm:text-sm flex items-center gap-1.5 shrink-0 cursor-pointer"
            >
              <PlusCircle className="w-4 h-4" />
              <span>حلقة جديدة</span>
            </button>

            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className={`h-9 sm:h-10 px-3 rounded-xl border text-xs font-semibold flex items-center gap-1.5 shrink-0 cursor-pointer ${
                githubReady
                  ? "bg-[#141311] border-[#C99A2E]/35 text-[#F3EFE6]"
                  : "bg-[#B91C1C]/20 border-[#B91C1C] text-red-200 animate-pulse"
              }`}
              aria-label="إعدادات GitHub"
            >
              <Settings className="w-4 h-4 text-[#C99A2E]" />
              <span className="hidden lg:inline">
                {githubReady ? "الإعدادات" : "أضف PAT"}
              </span>
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 pt-5 space-y-6">
        {bannerNotice ? (
          <div className="p-3.5 rounded-xl bg-emerald-950/60 border border-emerald-500/45 text-sm text-emerald-100 flex items-center justify-between gap-3">
            <span>{bannerNotice}</span>
            <button
              type="button"
              onClick={() => setBannerNotice(null)}
              className="text-xs text-[#C99A2E] font-bold cursor-pointer"
            >
              إخفاء
            </button>
          </div>
        ) : null}

        {bannerError ? (
          <div className="p-3.5 rounded-xl bg-[#B91C1C]/20 border border-[#B91C1C] text-sm text-[#F3EFE6] flex items-center justify-between gap-3">
            <span>{bannerError}</span>
            <button
              type="button"
              onClick={() => setBannerError(null)}
              className="text-xs text-[#C99A2E] font-bold cursor-pointer"
            >
              إخفاء
            </button>
          </div>
        ) : null}

        {topView === "create" ? (
          <CreateEpisodeForm
            submitting={busy}
            githubReady={githubReady}
            initialProductionMode={createInitialMode}
            priorEpisodes={episodes}
            onOpenSettings={() => setSettingsOpen(true)}
            onSubmit={handleCreateEpisode}
          />
        ) : topView === "playbook" ? (
          <ChannelPlaybookView
            playbook={playbook}
            onSelectEpisode={(id) => {
              setSelectedId(id);
              setTopView("workspace");
            }}
          />
        ) : topView === "workspace" && activeEpisode ? (
          <EpisodeFolderWorkspace
            episode={activeEpisode}
            allEpisodes={episodes}
            playbook={playbook}
            actionsUrl={actionsUrl}
            busy={busy}
            extractingShorts={extractingShorts}
            cloningWinner={cloningWinner}
            exploitingMode={exploitingMode}
            childShorts={activeEpisodeChildShorts}
            onBackToLibrary={() => {
              setTopView("library");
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
          <FactoryLibraryView
            episodes={episodes}
            onSelectEpisode={(ep) => {
              deriveBookFolderInfo(ep);
              setSelectedId(ep.id);
              setTopView("workspace");
            }}
            onDeleteEpisode={(id, e) => void handleDeleteEpisode(id, e)}
            onCreateNew={() => {
              setCreateInitialMode("standard_30s");
              setTopView("create");
            }}
            onCreateLoopShock={() => {
              setCreateInitialMode("loop_shock_15s");
              setTopView("create");
            }}
          />
        )}
      </main>

      <SettingsDrawer
        open={settingsOpen}
        settings={githubSettings}
        userEmail={session.user.email}
        onClose={() => setSettingsOpen(false)}
        onSave={setGithubSettings}
        onSignOut={() => void handleSignOut()}
      />
    </div>
  );
};

export default App;
