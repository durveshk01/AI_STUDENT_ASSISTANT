"use client";

import { useEffect, useState, use } from "react";
import { useRouter } from "next/navigation";
import { fetchApi } from "@/lib/api";
import type { DocumentResponse, SubjectResponse } from "@/lib/types";
import { Button, buttonVariants } from "@/components/ui/button";
import { MarkdownContent } from "@/components/ui/MarkdownContent";
import { FileText, ArrowLeft, Upload, Trash2, Sparkles, X } from "lucide-react";
import Link from "next/link";

export default function SubjectDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const resolvedParams = use(params);
  const subjectId = resolvedParams.id;
  const router = useRouter();
  
  const [subject, setSubject] = useState<SubjectResponse | null>(null);
  const [documents, setDocuments] = useState<DocumentResponse[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [summarizingId, setSummarizingId] = useState<string | null>(null);
  const [summaryData, setSummaryData] = useState<{ filename: string; content: string } | null>(null);
  const [error, setError] = useState("");

  const refreshDocuments = async () => {
    try {
      setError("");
      const docsData = await fetchApi<DocumentResponse[]>(`/api/documents?subject_id=${subjectId}`);
      setDocuments(docsData);
    } catch (err) {
      console.error(err);
      setError(err instanceof Error ? err.message : "Failed to refresh documents.");
    }
  };

  useEffect(() => {
    let active = true;

    const loadInitialData = async () => {
      try {
        const subjectData = await fetchApi<SubjectResponse>(`/api/subjects/${subjectId}`);
        const docsData = await fetchApi<DocumentResponse[]>(`/api/documents?subject_id=${subjectId}`);
        if (!active) return;
        setSubject(subjectData);
        setDocuments(docsData);
      } catch (err) {
        if (!active) return;
        console.error(err);
        router.push("/subjects");
      } finally {
        if (active) setLoading(false);
      }
    };

    void loadInitialData();
    return () => {
      active = false;
    };
  }, [router, subjectId]);

  useEffect(() => {
    if (!documents.some((doc) => doc.status === "uploading" || doc.status === "processing")) return;
    const interval = setInterval(async () => {
      try {
        const docsData = await fetchApi<DocumentResponse[]>(`/api/documents?subject_id=${subjectId}`);
        setDocuments(docsData);
      } catch (err) {
        console.error(err);
      }
    }, 2500);
    return () => clearInterval(interval);
  }, [documents, subjectId]);

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.currentTarget;
    const file = input.files?.[0];
    if (!file) return;

    setUploading(true);
    setError("");
    const formData = new FormData();
    formData.append("file", file);
    formData.append("subject_id", subjectId);

    try {
      await fetchApi<DocumentResponse>("/api/documents/upload", {
        method: "POST",
        body: formData,
      });
      await refreshDocuments();
    } catch (err) {
      console.error("Upload error:", err);
      setError(err instanceof Error ? err.message : "Failed to upload document");
    } finally {
      setUploading(false);
      input.value = "";
    }
  };

  const handleDelete = async (docId: string) => {
    if (!confirm("Delete this document?")) return;
    setError("");
    try {
      await fetchApi(`/api/documents/${docId}`, { method: "DELETE" });
      await refreshDocuments();
    } catch (err) {
      console.error(err);
      setError(err instanceof Error ? err.message : "Failed to delete document.");
    }
  };

  const handleRetry = async (docId: string) => {
    setRetryingId(docId);
    setError("");
    try {
      await fetchApi(`/api/documents/${docId}/retry`, { method: "POST" });
      await refreshDocuments();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not retry document processing.");
    } finally {
      setRetryingId(null);
    }
  };

  const handleSummarize = async (doc: DocumentResponse) => {
    setSummarizingId(doc.id);
    setError("");
    try {
      const data = await fetchApi<{ summary: string }>(`/api/documents/${doc.id}/summarize`, {
        method: "POST",
      });
      setSummaryData({ filename: doc.filename, content: data.summary });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not summarize document.");
    } finally {
      setSummarizingId(null);
    }
  };

  if (loading) return <div>Loading subject...</div>;
  if (!subject) return <div>Subject not found</div>;

  return (
    <div className="space-y-6">
      <Link href="/subjects" className="text-sm text-gray-500 hover:text-blue-600 flex items-center gap-1">
        <ArrowLeft className="w-4 h-4" /> Back to Subjects
      </Link>
      
      <div>
        <h1 className="text-3xl font-bold">{subject.name}</h1>
        <p className="text-gray-600 mt-1">{subject.description}</p>
      </div>

      {error && (
        <div role="alert" className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">
          {error}
        </div>
      )}

      {summaryData && (
        <div className="bg-blue-50/50 border border-blue-200 rounded-xl p-6 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-bold text-lg text-blue-950 flex items-center gap-2">
              <Sparkles className="w-5 h-5 text-blue-600" /> Summary: {summaryData.filename}
            </h2>
            <button
              type="button"
              onClick={() => setSummaryData(null)}
              className="text-gray-500 hover:text-gray-800 p-1"
              aria-label="Close summary"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <MarkdownContent content={summaryData.content} className="text-gray-800" />
        </div>
      )}

      <div className="bg-white p-6 rounded-xl shadow-sm border border-gray-100">
        <div className="flex justify-between items-center mb-6">
          <h2 className="text-xl font-bold">Study Materials</h2>
          
          <div className="relative">
            <input
              type="file"
              id="file-upload"
              className="hidden"
              onChange={handleFileUpload}
              accept=".pdf,.txt,.docx"
              disabled={uploading}
            />
            <label htmlFor="file-upload" className={uploading ? "pointer-events-none opacity-60" : ""}>
              <span className={`cursor-pointer ${buttonVariants()}`}>
                  <Upload className="w-4 h-4 mr-2" />
                  {uploading ? "Uploading..." : "Upload Document"}
              </span>
            </label>
          </div>
        </div>

        {documents.length === 0 ? (
          <div className="text-center py-12">
            <FileText className="w-12 h-12 text-gray-300 mx-auto mb-4" />
            <h3 className="text-lg font-medium text-gray-900">No documents yet</h3>
            <p className="text-gray-500 mt-1">Upload your first study material to start learning with your AI tutor.</p>
          </div>
        ) : (
          <div className="divide-y">
            {documents.map((doc) => (
              <div key={doc.id} className="py-4 flex justify-between items-center hover:bg-gray-50 px-2 rounded-lg transition-colors -mx-2">
                <div className="flex items-center gap-3">
                  <div className="p-2 bg-blue-100 text-blue-600 rounded">
                    <FileText className="w-5 h-5" />
                  </div>
                  <div>
                    <span className="font-medium text-gray-900">
                      {doc.filename}
                    </span>
                    <div className="text-xs text-gray-500 flex gap-2">
                      <span>{(doc.file_size / 1024 / 1024).toFixed(2)} MB</span>
                      <span>•</span>
                      <span className={`capitalize ${doc.status === 'completed' ? 'text-green-600' : doc.status === 'failed' ? 'text-red-600' : 'text-orange-500'}`}>
                        {doc.status}
                      </span>
                    </div>
                  </div>
                </div>
                
                <div className="flex gap-2">
                  {doc.status === "completed" && (
                    <>
                      <Button variant="outline" size="sm" onClick={() => handleSummarize(doc)} disabled={summarizingId === doc.id}>
                        {summarizingId === doc.id ? "Summarizing..." : "Summarize"}
                      </Button>
                      <Link href={`/viva?subject=${subjectId}&doc=${doc.id}`} className={buttonVariants({ variant: "outline", size: "sm" })}>
                        Start Viva
                      </Link>
                    </>
                  )}
                  {(doc.status === "failed" || doc.status === "completed") && (
                    <Button variant="outline" size="sm" onClick={() => handleRetry(doc.id)} disabled={retryingId === doc.id}>
                      {retryingId === doc.id ? "Processing..." : doc.status === "failed" ? "Retry processing" : "Reindex"}
                    </Button>
                  )}
                  <Link href={`/chat/new?subject=${subjectId}&doc=${doc.id}`} className={buttonVariants({ variant: "outline", size: "sm" })}>Ask AI</Link>
                  <Button variant="ghost" size="sm" onClick={() => handleDelete(doc.id)} className="text-gray-400 hover:text-red-500">
                    <Trash2 className="w-4 h-4" />
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
