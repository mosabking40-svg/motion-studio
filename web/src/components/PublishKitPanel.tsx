import React, { useState } from "react";
import { Check, Copy, Sparkles } from "lucide-react";
import { DEFAULT_CHANNEL_HANDLE, formatDossierBadge, normalizeChannelHandle, resolveFileNumber } from "../lib/factory";
import type { Episode, PublishKit } from "../types";

interface PublishKitPanelProps {
  episode: Episode;
  channelHandle?: string;
}

export function resolvePublishKit(episode: Episode, channelHandle = DEFAULT_CHANNEL_HANDLE): PublishKit {
  const sj = episode.script_json;
  const rawKit = episode.publish_kit || sj?.publish_kit;
  const handle = normalizeChannelHandle(channelHandle || sj?.channel_handle);
  const title = rawKit?.title || episode.title || sj?.title || "حلقة أثر";
  const coverA =
    rawKit?.cover_text_a ||
    sj?.cover_a_headline ||
    episode.cover_headline ||
    sj?.coverHeadline ||
    title;
  const coverB =
    rawKit?.cover_text_b ||
    sj?.cover_b_headline ||
    sj?.subtitle ||
    coverA;
  const rawCaption =
    rawKit?.caption ||
    episode.caption ||
    sj?.postKit?.caption ||
    "";
  const caption = rawCaption && !rawCaption.includes(handle)
    ? `${rawCaption}\n\n${handle}`
    : rawCaption;
  const pinnedComment =
    rawKit?.pinned_comment ||
    episode.pinned_comment ||
    sj?.postKit?.pinnedComment ||
    "";

  return {
    title,
    cover_text_a: coverA,
    cover_text_b: coverB,
    caption,
    pinned_comment: pinnedComment,
  };
}

export const PublishKitPanel: React.FC<PublishKitPanelProps> = ({ episode, channelHandle }) => {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [includeDossierInTitle, setIncludeDossierInTitle] = useState(true);
  const kit = resolvePublishKit(episode, channelHandle);
  const fileNum = resolveFileNumber(episode);
  const dossierTag = formatDossierBadge(fileNum);
  const formattedTitle =
    dossierTag && includeDossierInTitle && !kit.title.includes("ملف #")
      ? `${kit.title} (${dossierTag})`
      : kit.title;

  const handleCopy = async (key: string, text: string | null | undefined) => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
    }
    setCopiedKey(key);
    window.setTimeout(() => {
      setCopiedKey((prev) => (prev === key ? null : prev));
    }, 2000);
  };

  const fields: Array<{
    key: string;
    label: string;
    value: string;
    multiline?: boolean;
    fullWidth?: boolean;
  }> = [
    { key: "title", label: "عنوان الحلقة (CTR)", value: formattedTitle },
    { key: "cover_text_a", label: "نص الغلاف A (نفسي / فضول)", value: kit.cover_text_a },
    { key: "cover_text_b", label: "نص الغلاف B (مع الكتاب)", value: kit.cover_text_b },
    { key: "caption", label: "الوصف والهاشتاقات", value: kit.caption, multiline: true },
    {
      key: "pinned_comment",
      label: "التعليق المثبت للنقاش",
      value: kit.pinned_comment,
      multiline: true,
    },
  ];

  return (
    <div className="space-y-3 pt-3 border-t border-white/10">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h3 className="font-bold text-base text-[#C99A2E] flex items-center gap-2">
            <Sparkles className="w-4 h-4" />
            <span>عدّة النشر الجاهزة</span>
          </h3>
          {dossierTag ? (
            <button
              type="button"
              onClick={() => setIncludeDossierInTitle((v) => !v)}
              className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border transition cursor-pointer ${
                includeDossierInTitle
                  ? "bg-[#B91C1C]/25 border-[#B91C1C]/65 text-[#F3EFE6]"
                  : "bg-[#0A0A0A] border-white/15 text-[#A3A3A3]"
              }`}
              title="تبديل إرفاق رقم الملف مع عنوان النشر"
            >
              {dossierTag} {includeDossierInTitle ? "✓" : ""}
            </button>
          ) : null}
        </div>
        <span className="text-[11px] text-[#A3A3A3]">نسخ سريع بلمسة واحدة للهاتف</span>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
        {fields.map((field) => {
          const copied = copiedKey === field.key;
          return (
            <div
              key={field.key}
              className="p-3.5 rounded-xl bg-[#0A0A0A] border border-white/10 flex flex-col justify-between gap-3"
            >
              <div className="space-y-1.5">
                <div className="text-xs font-semibold text-[#A3A3A3]">{field.label}</div>
                <div
                  className={`text-sm font-medium text-[#F3EFE6] leading-relaxed ${
                    field.multiline ? "whitespace-pre-line line-clamp-5" : "line-clamp-3 font-bold"
                  }`}
                >
                  {field.value || "—"}
                </div>
              </div>

              <button
                type="button"
                disabled={!field.value}
                onClick={() => void handleCopy(field.key, field.value)}
                className={`w-full h-10 rounded-lg border text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer disabled:opacity-40 ${
                  copied
                    ? "bg-emerald-950/60 border-emerald-500/50 text-emerald-300"
                    : "bg-[#141311] border-[#C99A2E]/40 text-[#C99A2E] hover:bg-[#C99A2E]/10"
                }`}
              >
                {copied ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                    <span>تم النسخ ✓</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>نسخ</span>
                  </>
                )}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
};
