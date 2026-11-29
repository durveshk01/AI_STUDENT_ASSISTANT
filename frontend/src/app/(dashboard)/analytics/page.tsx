"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { fetchApi } from "@/lib/api";
import type { AnalyticsResponse } from "@/lib/types";
import { buttonVariants } from "@/components/ui/button";
import { formatStudyTime } from "@/lib/utils";
import {
  Book,
  BrainCircuit,
  CheckSquare,
  Clock,
  FileText,
  MessageSquare,
  Mic,
  Target,
} from "lucide-react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

export default function AnalyticsPage() {
  const [data, setData] = useState<AnalyticsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reloadCount, setReloadCount] = useState(0);

  useEffect(() => {
    let active = true;
    const loadAnalytics = async () => {
      try {
        const result = await fetchApi<AnalyticsResponse>("/api/analytics");
        if (active) setData(result);
      } catch (err) {
        console.error(err);
        if (active) setError(err instanceof Error ? err.message : "Failed to load analytics.");
      } finally {
        if (active) setLoading(false);
      }
    };
    void loadAnalytics();
    return () => {
      active = false;
    };
  }, [reloadCount]);

  if (loading) return <div>Loading analytics...</div>;
  if (!data) {
    return (
      <div className="flex flex-col items-center justify-center py-20 text-center">
        <h2 className="text-xl font-bold text-red-600 mb-2">Error loading analytics</h2>
        <p className="text-gray-600 mb-4">{error || "Please check your connection and try again."}</p>
        <button
          type="button"
          onClick={() => {
            setError("");
            setLoading(true);
            setReloadCount((c) => c + 1);
          }}
          className="px-4 py-2 bg-blue-600 text-white rounded-md hover:bg-blue-700"
        >
          Retry
        </button>
      </div>
    );
  }

  const quizChartData = (data.quiz_history || []).map((item, idx) => ({
    name: `#${idx + 1}`,
    percentage: item.percentage,
    score: `${item.score}/${item.total_questions}`,
    title: item.title,
  }));

  const subjectChartData = (data.subject_breakdown || []).map((item) => ({
    name:
      item.subject_name.length > 18
        ? `${item.subject_name.slice(0, 16)}…`
        : item.subject_name,
    Documents: item.documents_count,
    Quizzes: item.quizzes_count,
    Flashcards: item.flashcards_count,
  }));

  const activityChartData = (data.activity_breakdown || []).filter((item) => item.minutes > 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap justify-between items-center gap-4">
        <div>
          <h1 className="text-3xl font-bold">Analytics & Progress</h1>
          <p className="text-gray-600 mt-1">
            Live study activity, quiz mastery trends, and material coverage across your courses.
          </p>
        </div>
      </div>

      {/* Primary KPI Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
        <div className="bg-white p-5 rounded-xl shadow-sm border border-gray-100 flex items-center gap-4">
          <div className="p-3 bg-blue-100 text-blue-600 rounded-lg">
            <Book className="w-6 h-6" />
          </div>
          <div>
            <div className="text-sm text-gray-500">Subjects</div>
            <div className="text-2xl font-bold">{data.total_subjects}</div>
          </div>
        </div>

        <div className="bg-white p-5 rounded-xl shadow-sm border border-gray-100 flex items-center gap-4">
          <div className="p-3 bg-indigo-100 text-indigo-600 rounded-lg">
            <FileText className="w-6 h-6" />
          </div>
          <div>
            <div className="text-sm text-gray-500">Documents</div>
            <div className="text-2xl font-bold">{data.total_documents}</div>
          </div>
        </div>

        <div className="bg-white p-5 rounded-xl shadow-sm border border-gray-100 flex items-center gap-4">
          <div className="p-3 bg-green-100 text-green-600 rounded-lg">
            <CheckSquare className="w-6 h-6" />
          </div>
          <div>
            <div className="text-sm text-gray-500">Quizzes Done</div>
            <div className="text-2xl font-bold">{data.quizzes_completed}</div>
          </div>
        </div>

        <div className="bg-white p-5 rounded-xl shadow-sm border border-gray-100 flex items-center gap-4">
          <div className="p-3 bg-purple-100 text-purple-600 rounded-lg">
            <Target className="w-6 h-6" />
          </div>
          <div>
            <div className="text-sm text-gray-500">Avg Quiz Score</div>
            <div className="text-2xl font-bold">{data.average_quiz_score}%</div>
          </div>
        </div>

        <div className="bg-white p-5 rounded-xl shadow-sm border border-gray-100 flex items-center gap-4">
          <div className="p-3 bg-orange-100 text-orange-600 rounded-lg">
            <Clock className="w-6 h-6" />
          </div>
          <div>
            <div className="text-sm text-gray-500">Study Time</div>
            <div className="text-2xl font-bold">{formatStudyTime(data.study_time_minutes)}</div>
          </div>
        </div>

        <div className="bg-white p-5 rounded-xl shadow-sm border border-gray-100 flex items-center gap-4">
          <div className="p-3 bg-pink-100 text-pink-600 rounded-lg">
            <BrainCircuit className="w-6 h-6" />
          </div>
          <div>
            <div className="text-sm text-gray-500">Flashcards</div>
            <div className="text-2xl font-bold">{data.total_flashcards}</div>
          </div>
        </div>

        <div className="bg-white p-5 rounded-xl shadow-sm border border-gray-100 flex items-center gap-4">
          <div className="p-3 bg-cyan-100 text-cyan-600 rounded-lg">
            <MessageSquare className="w-6 h-6" />
          </div>
          <div>
            <div className="text-sm text-gray-500">AI Chats</div>
            <div className="text-2xl font-bold">{data.total_conversations}</div>
          </div>
        </div>

        <div className="bg-white p-5 rounded-xl shadow-sm border border-gray-100 flex items-center gap-4">
          <div className="p-3 bg-red-100 text-red-600 rounded-lg">
            <Mic className="w-6 h-6" />
          </div>
          <div>
            <div className="text-sm text-gray-500">Viva Avg Score</div>
            <div className="text-2xl font-bold">
              {data.viva_sessions_completed > 0 ? `${data.average_viva_score}%` : "—"}
            </div>
          </div>
        </div>
      </div>

      {/* Charts Row */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Quiz Score Trend */}
        <div className="bg-white p-6 rounded-xl shadow-sm border border-gray-100 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-bold text-gray-900">Quiz Performance Trend</h2>
            <span className="text-xs text-gray-500">{quizChartData.length} attempts</span>
          </div>

          {quizChartData.length === 0 ? (
            <div className="h-64 flex flex-col items-center justify-center text-center bg-gray-50 rounded-lg p-6">
              <p className="text-sm text-gray-600 mb-3">
                Complete a quiz to track your score progression over time.
              </p>
              <Link href="/quiz" className={buttonVariants({ size: "sm", variant: "outline" })}>
                Take a Quiz
              </Link>
            </div>
          ) : (
            <div className="h-64 w-full min-w-0">
              <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                <AreaChart data={quizChartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
                  <XAxis dataKey="name" tick={{ fontSize: 12 }} />
                  <YAxis domain={[0, 100]} tick={{ fontSize: 12 }} unit="%" />
                  <Tooltip />
                  <Area
                    type="monotone"
                    dataKey="percentage"
                    name="Score (%)"
                    stroke="#2563eb"
                    fill="#93c5fd"
                    fillOpacity={0.35}
                    isAnimationActive={false}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        {/* Study Time by Activity */}
        <div className="bg-white p-6 rounded-xl shadow-sm border border-gray-100 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-bold text-gray-900">Study Time by Activity</h2>
            <span className="text-xs text-gray-500">Tracked automatically in minutes</span>
          </div>

          {activityChartData.length === 0 ? (
            <div className="h-64 flex flex-col items-center justify-center text-center bg-gray-50 rounded-lg p-6">
              <p className="text-sm text-gray-600 mb-3">
                Study time is tracked automatically while using AI Chat, Quizzes, Flashcards, or Viva Mode.
              </p>
              <Link href="/viva" className={buttonVariants({ size: "sm", variant: "outline" })}>
                Try Viva Mode
              </Link>
            </div>
          ) : (
            <div className="h-64 w-full min-w-0">
              <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                <BarChart data={activityChartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
                  <XAxis dataKey="label" tick={{ fontSize: 12 }} />
                  <YAxis tick={{ fontSize: 12 }} unit="m" />
                  <Tooltip />
                  <Bar dataKey="minutes" name="Minutes" fill="#f97316" radius={[6, 6, 0, 0]} isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>

      {/* Subject Content & Study Coverage Chart */}
      <div className="bg-white p-6 rounded-xl shadow-sm border border-gray-100 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold text-gray-900">Course Material & Activity Coverage</h2>
          <span className="text-xs text-gray-500">{subjectChartData.length} subjects</span>
        </div>

        {subjectChartData.length === 0 ? (
          <div className="h-56 flex flex-col items-center justify-center text-center bg-gray-50 rounded-lg p-6">
            <p className="text-sm text-gray-600 mb-3">Create a subject to see course breakdowns.</p>
            <Link href="/subjects" className={buttonVariants({ size: "sm", variant: "outline" })}>
              Manage Subjects
            </Link>
          </div>
        ) : (
          <div className="h-72 w-full min-w-0">
            <ResponsiveContainer width="100%" height="100%" minWidth={0}>
              <BarChart data={subjectChartData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
                <XAxis dataKey="name" tick={{ fontSize: 12 }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 12 }} />
                <Tooltip />
                <Legend />
                <Bar dataKey="Documents" fill="#4f46e5" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                <Bar dataKey="Quizzes" fill="#16a34a" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                <Bar dataKey="Flashcards" fill="#9333ea" radius={[4, 4, 0, 0]} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>
    </div>
  );
}
