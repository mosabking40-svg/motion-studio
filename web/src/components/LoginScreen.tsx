import React, { useState } from "react";
import { Lock, Mail, Sparkles } from "lucide-react";
import { formatNetworkErrorAr } from "../lib/arabic";
import { supabase } from "../lib/supabase";

interface LoginScreenProps {
  onSuccess: () => void;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({ onSuccess }) => {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase) return;
    setLoading(true);
    setError(null);
    try {
      const { error: authErr } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });
      if (authErr) {
        throw authErr;
      }
      onSuccess();
    } catch (err) {
      const msg = formatNetworkErrorAr(err, "فشل تسجيل الدخول");
      setError(
        msg.includes("Invalid login credentials")
          ? "البريد الإلكتروني أو كلمة المرور غير صحيحة."
          : msg,
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#0A0A0A] text-[#F3EFE6] flex items-center justify-center p-4 relative overflow-hidden">
      {/* Subtle archival radial glow & grid */}
      <div
        className="pointer-events-none absolute inset-0 opacity-40"
        style={{
          backgroundImage:
            "radial-gradient(circle at 50% 25%, rgba(201,154,46,0.22) 0%, rgba(185,28,28,0.12) 38%, transparent 72%), linear-gradient(rgba(243,239,230,0.04) 1px, transparent 1px), linear-gradient(90deg, rgba(243,239,230,0.04) 1px, transparent 1px)",
          backgroundSize: "100% 100%, 44px 44px, 44px 44px",
        }}
      />

      <div className="relative w-full max-w-md bg-[#141311] border border-[#C99A2E]/40 rounded-2xl shadow-2xl overflow-hidden">
        <div className="h-1.5 w-full bg-gradient-to-l from-[#B91C1C] via-[#C99A2E] to-[#B91C1C]" />

        <div className="p-6 sm:p-8 space-y-6">
          <div className="text-center space-y-2">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#0A0A0A] border border-[#C99A2E]/40 text-xs text-[#C99A2E]">
              <Sparkles className="w-3.5 h-3.5" />
              <span>استوديو الإنتاج السحابي</span>
            </div>
            <h1 className="font-accent text-5xl font-bold text-[#F3EFE6] pt-1">أَثَر</h1>
            <p className="text-sm text-[#A3A3A3]" dir="ltr">
              @.athar953 • Autonomous Studio OS
            </p>
          </div>

          <form onSubmit={handleLogin} className="space-y-4">
            <div className="space-y-1.5">
              <label className="block text-sm font-medium text-[#F3EFE6]/90">
                البريد الإلكتروني
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-[#C99A2E] absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="email"
                  required
                  dir="ltr"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="w-full h-12 pr-10 pl-3 rounded-xl bg-[#0A0A0A] border border-[#C99A2E]/30 text-[#F3EFE6] placeholder:text-[#A3A3A3]/50 focus:outline-none focus:border-[#C99A2E] text-left"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="block text-sm font-medium text-[#F3EFE6]/90">
                كلمة المرور
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-[#C99A2E] absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="password"
                  required
                  dir="ltr"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full h-12 pr-10 pl-3 rounded-xl bg-[#0A0A0A] border border-[#C99A2E]/30 text-[#F3EFE6] placeholder:text-[#A3A3A3]/50 focus:outline-none focus:border-[#C99A2E] text-left"
                />
              </div>
            </div>

            {error ? (
              <div className="p-3 rounded-xl bg-[#B91C1C]/20 border border-[#B91C1C]/60 text-sm text-[#F3EFE6]">
                {error}
              </div>
            ) : null}

            <button
              type="submit"
              disabled={loading}
              className="w-full h-12 rounded-xl bg-[#C99A2E] hover:bg-[#d8a735] active:scale-[0.99] text-[#0A0A0A] font-bold text-base transition disabled:opacity-50 cursor-pointer"
            >
              {loading ? "جاري تسجيل الدخول..." : "دخول إلى الاستوديو"}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
};
