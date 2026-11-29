"use client";

import { Suspense, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { fetchApi } from "@/lib/api";
import type {
  DocumentResponse,
  SubjectResponse,
  VivaAnswerResponse,
  VivaStartResponse,
} from "@/lib/types";
import { Button, buttonVariants } from "@/components/ui/button";
import { MarkdownContent } from "@/components/ui/MarkdownContent";
import {
  AlertCircle,
  Award,
  CheckCircle2,
  Mic,
  MicOff,
  RotateCcw,
  Send,
  Sparkles,
  Volume2,
  VolumeX,
} from "lucide-react";

interface VivaTurn {
  question: string;
  answer: string;
  evaluation: string;
  score: number;
  missingConcepts: string[];
}

interface SpeechRecognitionResultLike {
  0: { transcript: string };
}

interface SpeechRecognitionEventLike {
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionInstance {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechRecognitionConstructor = new () => SpeechRecognitionInstance;

function subscribeNoop() {
  return () => {};
}

function getSpeechRecognitionConstructor(): SpeechRecognitionConstructor | null {
  if (typeof window === "undefined") return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
  };
  return win.SpeechRecognition || win.webkitSpeechRecognition || null;
}

function getScoreBadgeClasses(score: number): string {
  if (score >= 75) return "bg-green-100 text-green-700 border-green-200";
  if (score >= 50) return "bg-amber-100 text-amber-700 border-amber-200";
  return "bg-red-100 text-red-700 border-red-200";
}

function VivaModeContent() {
  const searchParams = useSearchParams();
  const initialSubject = searchParams.get("subject") || "";
  const initialDoc = searchParams.get("doc") || "";

  const [subjects, setSubjects] = useState<SubjectResponse[]>([]);
  const [documents, setDocuments] = useState<DocumentResponse[]>([]);
  const [subjectId, setSubjectId] = useState(initialSubject);
  const [documentId, setDocumentId] = useState(initialDoc);
  const [topic, setTopic] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const [activeQuestion, setActiveQuestion] = useState<string | null>(null);
  const [userAnswer, setUserAnswer] = useState("");
  const [turns, setTurns] = useState<VivaTurn[]>([]);
  const [finished, setFinished] = useState(false);

  const [voiceReadAloud, setVoiceReadAloud] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);

  const isClient = useSyncExternalStore(
    subscribeNoop,
    () => true,
    () => false
  );
  const ttsSupported = isClient && "speechSynthesis" in window;
  const speechSupported = isClient && getSpeechRecognitionConstructor() !== null;

  useEffect(() => {
    return () => {
      recognitionRef.current?.stop();
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  useEffect(() => {
    let active = true;
    const loadSubjects = async () => {
      try {
        const data = await fetchApi<SubjectResponse[]>("/api/subjects");
        if (!active) return;
        setSubjects(data);
        if (initialSubject && data.some((s) => s.id === initialSubject)) {
          setSubjectId(initialSubject);
        } else if (data.length > 0) {
          setSubjectId((prev) => prev || data[0].id);
        }
      } catch (err) {
        if (active) {
          setError(err instanceof Error ? err.message : "Failed to load subjects.");
        }
      }
    };
    void loadSubjects();
    return () => {
      active = false;
    };
  }, [initialSubject]);

  useEffect(() => {
    if (!subjectId) return;
    let active = true;
    const loadDocs = async () => {
      try {
        const docs = await fetchApi<DocumentResponse[]>(`/api/documents?subject_id=${subjectId}`);
        if (!active) return;
        const completed = docs.filter((d) => d.status === "completed");
        setDocuments(completed);
        setDocumentId((prev) => (completed.some((d) => d.id === prev) ? prev : ""));
      } catch (err) {
        console.error(err);
      }
    };
    void loadDocs();
    return () => {
      active = false;
    };
  }, [subjectId]);

  const speakText = (text: string) => {
    if (!voiceReadAloud || typeof window === "undefined" || !("speechSynthesis" in window)) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    window.speechSynthesis.speak(utterance);
  };

  const toggleDictation = () => {
    if (isListening) {
      recognitionRef.current?.stop();
      setIsListening(false);
      return;
    }

    const RecognitionCtor = getSpeechRecognitionConstructor();
    if (!RecognitionCtor) return;

    const recognition = new RecognitionCtor();
    recognition.lang = "en-US";
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;
    recognition.onresult = (event) => {
      const transcript = Array.from(event.results)
        .map((r) => r[0]?.transcript || "")
        .join(" ")
        .trim();
      if (transcript) {
        setUserAnswer((prev) => (prev ? `${prev} ${transcript}` : transcript));
      }
    };
    recognition.onerror = () => setIsListening(false);
    recognition.onend = () => setIsListening(false);
    recognitionRef.current = recognition;
    setIsListening(true);
    recognition.start();
  };

  const handleStartViva = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTopic = topic.trim();
    if (!subjectId) return setError("Please select a subject first.");
    if (!cleanTopic) return setError("Please enter a topic for your viva.");

    setLoading(true);
    setError("");
    setTurns([]);
    setFinished(false);
    setUserAnswer("");

    try {
      const res = await fetchApi<VivaStartResponse>("/api/viva/start", {
        method: "POST",
        body: JSON.stringify({
          subject_id: subjectId,
          document_id: documentId || undefined,
          topic: cleanTopic,
        }),
      });
      setActiveQuestion(res.question);
      speakText(res.question);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to start Viva session.");
    } finally {
      setLoading(false);
    }
  };

  const handleEvaluateAnswer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeQuestion) return;
    const cleanAnswer = userAnswer.trim();
    if (!cleanAnswer) return setError("Please enter or dictate your answer before submitting.");

    if (isListening) {
      recognitionRef.current?.stop();
      setIsListening(false);
    }

    setLoading(true);
    setError("");

    try {
      const res = await fetchApi<VivaAnswerResponse>("/api/viva/evaluate", {
        method: "POST",
        body: JSON.stringify({
          subject_id: subjectId,
          document_id: documentId || undefined,
          question: activeQuestion,
          user_answer: cleanAnswer,
        }),
      });

      void fetchApi("/api/analytics/sessions", {
        method: "POST",
        body: JSON.stringify({
          activity_type: "viva",
          duration_seconds: 0,
          subject_id: subjectId,
          score: res.correctness_score,
          topic: topic.trim(),
        }),
      }).catch(() => {});

      setTurns((prev) => [
        ...prev,
        {
          question: activeQuestion,
          answer: cleanAnswer,
          evaluation: res.evaluation,
          score: res.correctness_score,
          missingConcepts: res.missing_concepts || [],
        },
      ]);
      setUserAnswer("");

      if (res.next_question) {
        setActiveQuestion(res.next_question);
        speakText(res.next_question);
      } else {
        setActiveQuestion(null);
        setFinished(true);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to evaluate answer.");
    } finally {
      setLoading(false);
    }
  };

  const resetSession = () => {
    recognitionRef.current?.stop();
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    setActiveQuestion(null);
    setUserAnswer("");
    setTurns([]);
    setFinished(false);
    setError("");
  };

  const averageScore =
    turns.length > 0
      ? Math.round(turns.reduce((acc, turn) => acc + turn.score, 0) / turns.length)
      : null;

  const allMissingConcepts = Array.from(
    new Set(turns.flatMap((turn) => turn.missingConcepts))
  );

  return (
    <div className="space-y-6 max-w-4xl mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold flex items-center gap-2">
            <Mic className="w-7 h-7 text-red-600" />
            Viva / Oral Exam Mode
          </h1>
          <p className="text-gray-600 mt-1">
            Practice defending concepts aloud or in writing against an AI examiner grounded in your notes.
          </p>
        </div>

        {ttsSupported && (
          <button
            type="button"
            onClick={() => {
              const next = !voiceReadAloud;
              setVoiceReadAloud(next);
              if (!next && typeof window !== "undefined" && "speechSynthesis" in window) {
                window.speechSynthesis.cancel();
              }
            }}
            className={`inline-flex items-center gap-2 px-3 py-2 rounded-lg text-sm border transition-colors ${
              voiceReadAloud
                ? "bg-blue-50 border-blue-200 text-blue-700"
                : "bg-white border-gray-200 text-gray-600 hover:bg-gray-50"
            }`}
          >
            {voiceReadAloud ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
            {voiceReadAloud ? "Voice Read-Aloud On" : "Voice Read-Aloud Off"}
          </button>
        )}
      </div>

      {error && (
        <div role="alert" className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
          <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {!activeQuestion && !finished ? (
        <div className="bg-white p-6 rounded-xl shadow-sm border border-gray-100 max-w-2xl">
          <h2 className="text-xl font-bold mb-4">Configure Oral Exam</h2>
          <form onSubmit={handleStartViva} className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Subject</label>
              <select
                className="w-full px-3 py-2 border rounded-md bg-white"
                value={subjectId}
                onChange={(e) => setSubjectId(e.target.value)}
                required
              >
                {subjects.length === 0 && <option value="">No subjects available</option>}
                {subjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Document Scope (optional)
              </label>
              <select
                className="w-full px-3 py-2 border rounded-md bg-white"
                value={documentId}
                onChange={(e) => setDocumentId(e.target.value)}
                disabled={documents.length === 0}
              >
                <option value="">All completed documents in this subject</option>
                {documents.map((doc) => (
                  <option key={doc.id} value={doc.id}>
                    {doc.filename}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Exam Topic</label>
              <input
                type="text"
                className="w-full px-3 py-2 border rounded-md"
                placeholder="e.g. Circular Singly Linked List, Normalization, Virtual Memory"
                value={topic}
                onChange={(e) => setTopic(e.target.value)}
                required
              />
              {subjects.find((s) => s.id === subjectId) && (
                <button
                  type="button"
                  onClick={() =>
                    setTopic(subjects.find((s) => s.id === subjectId)?.name || "")
                  }
                  className="mt-2 text-xs text-blue-600 hover:underline"
                >
                  Use subject name as topic
                </button>
              )}
            </div>

            <Button type="submit" disabled={loading || subjects.length === 0} className="w-full">
              {loading ? "Preparing Examiner..." : "Start Viva Exam"}
            </Button>
          </form>
        </div>
      ) : (
        <div className="space-y-6">
          {/* Session Status Bar */}
          <div className="bg-white p-4 rounded-xl shadow-sm border border-gray-100 flex flex-wrap items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <span className="font-semibold text-gray-900">
                {subjects.find((s) => s.id === subjectId)?.name}
              </span>
              <span className="text-gray-400">•</span>
              <span className="text-blue-700 bg-blue-50 px-2.5 py-0.5 rounded-full font-medium">
                Topic: {topic}
              </span>
              <span className="text-gray-400">•</span>
              <span className="text-gray-600">
                Answered: <strong>{turns.length}</strong>
              </span>
              {averageScore !== null && (
                <>
                  <span className="text-gray-400">•</span>
                  <span className={`px-2.5 py-0.5 rounded-full border text-xs font-semibold ${getScoreBadgeClasses(averageScore)}`}>
                    Avg Score: {averageScore}/100
                  </span>
                </>
              )}
            </div>

            <div className="flex gap-2">
              {!finished && turns.length > 0 && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setActiveQuestion(null);
                    setFinished(true);
                  }}
                >
                  Finish Session
                </Button>
              )}
              <Button type="button" variant="outline" size="sm" onClick={resetSession}>
                <RotateCcw className="w-3.5 h-3.5 mr-1.5" />
                New Topic
              </Button>
            </div>
          </div>

          {/* Answered Turns */}
          {turns.map((turn, idx) => (
            <div key={idx} className="bg-white p-6 rounded-xl shadow-sm border border-gray-100 space-y-4">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <div className="text-xs font-semibold uppercase tracking-wider text-gray-400 mb-1">
                    Question {idx + 1}
                  </div>
                  <MarkdownContent content={turn.question} className="font-medium text-gray-900" />
                </div>
                <span className={`px-3 py-1 rounded-full border text-xs font-bold shrink-0 ${getScoreBadgeClasses(turn.score)}`}>
                  {turn.score}/100
                </span>
              </div>

              <div className="bg-blue-50/70 border border-blue-100 rounded-lg p-3 text-sm text-gray-800">
                <span className="font-semibold text-blue-900 block mb-1">Your Answer:</span>
                {turn.answer}
              </div>

              <div className="bg-gray-50 border border-gray-200/80 rounded-lg p-4 space-y-3">
                <div className="text-xs font-semibold uppercase tracking-wider text-gray-500 flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-emerald-600" />
                  Examiner Feedback
                </div>
                <MarkdownContent content={turn.evaluation} className="text-gray-700" />
                {turn.missingConcepts.length > 0 && (
                  <div className="pt-2 border-t border-gray-200 flex flex-wrap gap-2 items-center">
                    <span className="text-xs font-semibold text-gray-500">Missing concepts:</span>
                    {turn.missingConcepts.map((concept, cIdx) => (
                      <span
                        key={cIdx}
                        className="text-xs px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-800 font-medium"
                      >
                        {concept}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ))}

          {/* Current Examiner Question */}
          {activeQuestion && !finished && (
            <div className="bg-white p-6 rounded-xl shadow-sm border-2 border-blue-100 space-y-4">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <div className="text-xs font-semibold uppercase tracking-wider text-blue-600 mb-1">
                    Examiner Question {turns.length + 1}
                  </div>
                  <MarkdownContent content={activeQuestion} className="text-base font-medium text-gray-900" />
                </div>
                {ttsSupported && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      window.speechSynthesis.cancel();
                      window.speechSynthesis.speak(new SpeechSynthesisUtterance(activeQuestion));
                    }}
                    aria-label="Read question aloud"
                  >
                    <Volume2 className="w-4 h-4" />
                  </Button>
                )}
              </div>

              <form onSubmit={handleEvaluateAnswer} className="space-y-3">
                <textarea
                  rows={4}
                  className="w-full p-3 border rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm"
                  placeholder="Type your conceptual explanation here (or use Voice Answer if your browser supports speech recognition)..."
                  value={userAnswer}
                  onChange={(e) => setUserAnswer(e.target.value)}
                  disabled={loading}
                  required
                />

                <div className="flex flex-wrap items-center justify-between gap-3">
                  {speechSupported ? (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={toggleDictation}
                      disabled={loading}
                      className={isListening ? "border-red-300 bg-red-50 text-red-700" : ""}
                    >
                      {isListening ? (
                        <>
                          <MicOff className="w-4 h-4 mr-2" />
                          Stop Recording
                        </>
                      ) : (
                        <>
                          <Mic className="w-4 h-4 mr-2" />
                          Speak Answer
                        </>
                      )}
                    </Button>
                  ) : (
                    <span className="text-xs text-gray-400">
                      Answer concisely and include core principles and edge cases.
                    </span>
                  )}

                  <Button type="submit" disabled={loading || !userAnswer.trim()}>
                    <Send className="w-4 h-4 mr-2" />
                    {loading ? "Evaluating..." : "Submit Answer"}
                  </Button>
                </div>
              </form>
            </div>
          )}

          {/* Session Summary Card */}
          {finished && (
            <div className="bg-gradient-to-br from-emerald-50 to-white p-8 rounded-2xl border border-emerald-200 space-y-5">
              <div className="flex items-center gap-3">
                <div className="p-3 bg-emerald-100 text-emerald-700 rounded-xl">
                  <Award className="w-7 h-7" />
                </div>
                <div>
                  <h2 className="text-2xl font-bold text-gray-900">Viva Session Complete</h2>
                  <p className="text-sm text-gray-600">
                    You answered {turns.length} {turns.length === 1 ? "question" : "questions"} on{" "}
                    <strong>{topic}</strong>
                    {averageScore !== null ? ` with an average score of ${averageScore}/100.` : "."}
                  </p>
                </div>
              </div>

              {allMissingConcepts.length > 0 && (
                <div className="bg-white p-4 rounded-xl border border-emerald-100 space-y-2">
                  <div className="text-sm font-semibold text-gray-800 flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                    Key Concepts to Review Next
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {allMissingConcepts.map((item, idx) => (
                      <span
                        key={idx}
                        className="text-xs px-3 py-1 rounded-full bg-amber-50 border border-amber-200 text-amber-800 font-medium"
                      >
                        {item}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex flex-wrap gap-3">
                <Button type="button" onClick={resetSession}>
                  Practice Another Topic
                </Button>
                <Link href="/analytics" className={buttonVariants({ variant: "outline" })}>
                  View Analytics
                </Link>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default function VivaPage() {
  return (
    <Suspense fallback={<div className="py-12 text-center text-gray-500">Loading Viva Mode...</div>}>
      <VivaModeContent />
    </Suspense>
  );
}
