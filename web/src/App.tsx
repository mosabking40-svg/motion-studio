import React, { useCallback, useEffect, useMemo, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import {
  AlertTriangle,
  Loader2,
  PlusCircle,
  Settings,
  Trash2,
} from "lucide-react";
import { CompletedOutputCard } from "./components/CompletedOutputCard";
import { CreateEpisodeForm } from "./components/CreateEpisodeForm";
import { LoginScreen } from "./components/LoginScreen";
import { ProgressTracker } from "./components/ProgressTracker";
import { ScriptEditor } from "./components/ScriptEditor";
import { SettingsDrawer } from "./components/SettingsDrawer";
import { buildEpisodeSlug, formatDurationAr, formatNetworkErrorAr } from "./lib/arabic";
import {
  getActionsUrl,
  isGitHubConfigured,
  loadGitHubSettings,
  triggerAtharWorkflow,
} from "./lib/github";
import { isSupabaseConfigured, supabase } from "./lib/supabase";
import type {
  Episode,
  EpisodeStatus,
  GitHubSettings,
  Platform,
  PublishKit,
  ScriptJson,
  ThemeSelection,
  WorkflowMode,
} from "./types";

const STATUS_BADGE: Record<EpisodeStatus, { label: string; cls: string }> = {
  drafting: {
    label: "جاري الكتابة",
    cls: "bg-amber-950/70 text-amber-300 border-amber-500/40",
  },
  script_ready: {
    label: "جاهز للمراجعة",
    cls: "bg-[#C99A2E]/20 text-[#C99A2E] border-[#C99A2E]/50",
  },
  rendering: {
    label: "جاري الرندر",
    cls: "bg-sky-950/70 text-sky-300 border-sky-500/40",
  },
  completed: {
    label: "مكتمل",
    cls: "bg-emerald-950/70 text-emerald-300 border-emerald-500/40",
  },
  failed: {
    label: "فشل",
    cls: "bg-[#B91C1C]/25 text-red-300 border-[#B91C1C]/60",
  },
};

export const App: React.FC = () => {
  const [session, setSession] = useState<Session | null>(null);
  const [authReady, setAuthReady] = useState(false);

  const [githubSettings, setGithubSettings] = useState<GitHubSettings>(() =>
    loadGitHubSettings(),
  );
  const [settingsOpen, setSettingsOpen] = useState(false);

  const [episodes, setEpisodes] = useState<Episode[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(true);
  const [forceEditorId, setForceEditorId] = useState<string | null>(null);

  const [busy, setBusy] = useState(false);
  const [extractingShorts, setExtractingShorts] = useState(false);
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

      const scriptSkeleton =
        payload.theme === "auto"
          ? { slug, themeMode: "auto" as const, scenes: [] }
          : { slug, theme: payload.theme, themeMode: "manual" as const, scenes: [] };

      const { data: inserted, error: insertErr } = await supabase
        .from("episodes")
        .insert({
          slug,
          platform: payload.platform,
          target_duration_sec: payload.targetDurationSec,
          user_prompt: payload.userPrompt,
          status: initialStatus,
          script_json: scriptSkeleton,
        })
        .select("*")
        .single();

      if (insertErr || !inserted) {
        throw insertErr || new Error("تعذر حفظ الحلقة في Supabase");
      }

      const newEp = inserted as Episode;
      setEpisodes((prev) => [newEp, ...prev]);
      setSelectedId(newEp.id);
      setShowCreate(false);
      setForceEditorId(null);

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
      setForceEditorId(null);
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
          setShowCreate(false);
          setForceEditorId(null);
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
        setShowCreate(true);
      }
    } catch (err) {
      setBannerError(formatNetworkErrorAr(err, "تعذر حذف الحلقة."));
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
        <div className="max-w-5xl mx-auto px-4 h-16 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => {
              setShowCreate(true);
              setSelectedId(null);
              setForceEditorId(null);
            }}
            className="flex items-center gap-3 cursor-pointer"
          >
            <span className="font-accent text-3xl font-bold text-[#F3EFE6] leading-none">
              أَثَر
            </span>
            <span className="hidden sm:inline-block h-5 w-px bg-[#C99A2E]/35" />
            <span className="hidden sm:inline-block text-xs text-[#C99A2E] font-semibold">
              استوديو الإنتاج الذكي
            </span>
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setShowCreate(true);
                setSelectedId(null);
                setForceEditorId(null);
              }}
              className="h-10 px-3.5 rounded-xl bg-[#C99A2E] text-[#0A0A0A] font-bold text-xs sm:text-sm flex items-center gap-1.5 cursor-pointer"
            >
              <PlusCircle className="w-4 h-4" />
              <span>حلقة جديدة</span>
            </button>

            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className={`h-10 px-3 rounded-xl border text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
                githubReady
                  ? "bg-[#141311] border-[#C99A2E]/35 text-[#F3EFE6]"
                  : "bg-[#B91C1C]/20 border-[#B91C1C] text-red-200 animate-pulse"
              }`}
              aria-label="إعدادات GitHub"
            >
              <Settings className="w-4 h-4 text-[#C99A2E]" />
              <span className="hidden sm:inline">
                {githubReady ? "الإعدادات" : "أضف PAT"}
              </span>
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 pt-5 space-y-6">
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

        {/* Recent Episodes Horizontal Strip */}
        {episodes.length > 0 ? (
          <section className="space-y-2">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-bold text-[#A3A3A3] tracking-wide">
                الحلقات الأخيرة ({episodes.length})
              </h2>
            </div>
            <div className="flex gap-2.5 overflow-x-auto pb-2">
              {episodes.map((ep) => {
                const badge = STATUS_BADGE[ep.status] || STATUS_BADGE.drafting;
                const isSelected = !showCreate && activeEpisode?.id === ep.id;
                return (
                  <div
                    key={ep.id}
                    onClick={() => {
                      setSelectedId(ep.id);
                      setShowCreate(false);
                      setForceEditorId(null);
                    }}
                    className={`min-w-[215px] max-w-[240px] p-3 rounded-xl border transition cursor-pointer shrink-0 flex flex-col justify-between gap-2 ${
                      isSelected
                        ? "bg-[#141311] border-[#C99A2E] shadow-lg"
                        : "bg-[#141311]/70 border-white/10 hover:border-[#C99A2E]/40"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`px-2 py-0.5 rounded-md text-[11px] font-bold border ${badge.cls}`}
                      >
                        {badge.label}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => void handleDeleteEpisode(ep.id, e)}
                        className="text-[#A3A3A3]/70 hover:text-[#B91C1C] p-1 cursor-pointer"
                        aria-label="حذف الحلقة"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div className="text-sm font-bold text-[#F3EFE6] line-clamp-1">
                      {ep.title || ep.user_prompt}
                    </div>
                    <div className="text-[11px] text-[#A3A3A3] flex items-center justify-between gap-1">
                      <span>
                        {ep.platform === "youtube" ? "16:9 يوتيوب" : "9:16 تيك توك"}
                        {ep.script_json?.parentEpisodeId
                          ? ` • مقطع #${ep.script_json.extractIndex || ""}`
                          : ""}
                      </span>
                      <span>{formatDurationAr(ep.actual_duration_sec || ep.target_duration_sec)}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        ) : null}

        {/* Primary Workspace */}
        {showCreate || !activeEpisode ? (
          <CreateEpisodeForm
            submitting={busy}
            githubReady={githubReady}
            onOpenSettings={() => setSettingsOpen(true)}
            onSubmit={handleCreateEpisode}
          />
        ) : activeEpisode.status === "drafting" ||
          activeEpisode.status === "rendering" ||
          activeEpisode.status === "failed" ? (
          <ProgressTracker
            episode={activeEpisode}
            actionsUrl={actionsUrl}
            onRefresh={() => void fetchEpisodes()}
            onRetryRender={() => void handleRetryEpisode(activeEpisode)}
            onEditScript={() => setForceEditorId(activeEpisode.id)}
          />
        ) : null}

        {!showCreate &&
        activeEpisode &&
        (activeEpisode.status === "script_ready" ||
          (forceEditorId === activeEpisode.id && activeEpisode.script_json?.scenes?.length)) ? (
          <ScriptEditor
            episode={activeEpisode}
            busy={busy}
            extractingShorts={extractingShorts}
            childShorts={activeEpisodeChildShorts}
            onSaveDraft={(patch) => handleSaveDraft(activeEpisode.id, patch)}
            onApproveAndRender={(patch) => handleApproveAndRender(activeEpisode.id, patch)}
            onExtractShorts={() => void handleExtractThreeShorts(activeEpisode)}
            onSelectEpisode={(id) => {
              setSelectedId(id);
              setShowCreate(false);
              setForceEditorId(null);
            }}
          />
        ) : null}

        {!showCreate &&
        activeEpisode &&
        activeEpisode.status === "completed" &&
        forceEditorId !== activeEpisode.id ? (
          <CompletedOutputCard
            episode={activeEpisode}
            busy={busy}
            extractingShorts={extractingShorts}
            childShorts={activeEpisodeChildShorts}
            onEditScript={() => setForceEditorId(activeEpisode.id)}
            onReRender={() => void handleRetryEpisode(activeEpisode)}
            onExtractShorts={() => void handleExtractThreeShorts(activeEpisode)}
            onSelectEpisode={(id) => {
              setSelectedId(id);
              setShowCreate(false);
              setForceEditorId(null);
            }}
          />
        ) : null}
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
