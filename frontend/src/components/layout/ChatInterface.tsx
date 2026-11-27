"use client";

import { useState, useRef, useEffect } from "react";
import { useRouter } from "next/navigation";
import { API_REQUEST_TIMEOUT_MS, fetchApi, formatRequestError, getApiHeaders, getApiUrl } from "@/lib/api";
import type { ChatMessage, ChatSource, ConversationResponse, SubjectResponse } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Send, User as UserIcon, Bot, FileText, AlertCircle } from "lucide-react";
import ReactMarkdown from "react-markdown";

interface ChatStreamEvent {
  content?: string;
  sources?: ChatSource[];
  conversation_id?: string;
  error?: string;
}

export default function ChatInterface({ conversationId, initialSubjectId, initialDocumentId }: { conversationId?: string, initialSubjectId?: string, initialDocumentId?: string }) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [subjects, setSubjects] = useState<SubjectResponse[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const router = useRouter();
  const messagesEndRef = useRef<HTMLDivElement>(null);

  const [selectedSubject, setSelectedSubject] = useState(initialSubjectId || "");
  const selectedDocument = initialDocumentId || "";

  useEffect(() => {
    let active = true;
    if (conversationId) {
      const loadConv = async () => {
        try {
          const conv = await fetchApi<ConversationResponse>(`/api/chat/conversations/${conversationId}`);
          if (!active) return;
          setMessages(conv.messages || []);
          if (conv.subject_id) setSelectedSubject(conv.subject_id);
        } catch (err) {
          console.error(err);
        }
      };
      void loadConv();
    } else {
      const loadSubjects = async () => {
        try {
          const data = await fetchApi<SubjectResponse[]>("/api/subjects");
          if (active) setSubjects(data);
        } catch (err) {
          console.error(err);
        }
      };
      void loadSubjects();
    }
    return () => {
      active = false;
    };
  }, [conversationId]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || loading) return;

    const userMessage: ChatMessage = { role: "user", content: trimmed };
    setMessages((prev) => [...prev, userMessage, { role: "assistant", content: "" }]);
    setInput("");
    setLoading(true);

    const controller = new AbortController();
    let timedOut = false;
    const timeoutId = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, API_REQUEST_TIMEOUT_MS);

    try {
      const response = await fetch(getApiUrl("/api/chat/"), {
        method: "POST",
        headers: getApiHeaders({ "Content-Type": "application/json" }),
        signal: controller.signal,
        body: JSON.stringify({
          conversation_id: conversationId,
          subject_id: selectedSubject || undefined,
          document_id: selectedDocument || undefined,
          query: userMessage.content,
        }),
      });

      if (!response.ok) {
        let message = `Failed to send message (HTTP ${response.status}).`;
        try {
          const payload = (await response.json()) as { detail?: unknown };
          if (typeof payload.detail === "string") message = payload.detail;
        } catch {
          // Keep the status-based message if the error response is not JSON.
        }
        throw new Error(message);
      }

      if (!response.body) throw new Error("No response body from server");
      const reader = response.body.getReader();
      const decoder = new TextDecoder("utf-8");

      let aiContent = "";
      let newConvId = conversationId;
      let buffer = "";

      const processEvents = (events: string[]): boolean => {
        for (const event of events) {
          for (const line of event.split(/\r?\n/)) {
            if (!line.startsWith("data: ")) continue;
            const dataStr = line.slice(6);
            if (dataStr.trim() === "[DONE]") {
              return true;
            }
            try {
              const data = JSON.parse(dataStr) as ChatStreamEvent;
              if (data.error) {
                throw new Error(data.error);
              }
              if (typeof data.content === "string") {
                aiContent += data.content;
                setMessages((prev) => {
                  const newMsgs = [...prev];
                  const lastIndex = newMsgs.length - 1;
                  newMsgs[lastIndex] = { ...newMsgs[lastIndex], content: aiContent };
                  return newMsgs;
                });
              }
              if (data.sources) {
                setMessages((prev) => {
                  const newMsgs = [...prev];
                  const lastIndex = newMsgs.length - 1;
                  newMsgs[lastIndex] = { ...newMsgs[lastIndex], sources: data.sources };
                  return newMsgs;
                });
              }
              if (data.conversation_id && !conversationId) {
                newConvId = data.conversation_id;
              }
            } catch (parseErr) {
              if (parseErr instanceof Error && !(parseErr instanceof SyntaxError)) {
                throw parseErr;
              }
              console.error("Failed to parse JSON chunk:", dataStr);
            }
          }
        }
        return false;
      };

      while (true) {
        const { done, value } = await reader.read();
        if (done) {
          buffer += decoder.decode();
          if (buffer.trim()) {
            processEvents(buffer.split(/\r?\n\r?\n/));
          }
          break;
        }

        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.split(/\r?\n\r?\n/);
        buffer = parts.pop() || "";

        if (processEvents(parts)) break;
      }

      if (!conversationId && newConvId) {
        router.replace(`/chat/${newConvId}`);
      }
    } catch (err) {
      console.error(err);
      const formatted = formatRequestError(err, timedOut);
      setMessages((prev) => {
        const next = [...prev];
        const last = next[next.length - 1];
        if (last && last.role === "assistant" && !last.content) {
          next[next.length - 1] = { role: "system", content: formatted.message };
        } else {
          next.push({ role: "system", content: formatted.message });
        }
        return next;
      });
    } finally {
      clearTimeout(timeoutId);
      setLoading(false);
    }
  };

  return (
    <div className="flex flex-col h-[calc(100vh-120px)] bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
      {/* Header filters */}
      <div className="p-4 border-b bg-gray-50 flex flex-wrap items-center justify-between gap-4">
        <div className="text-sm text-gray-600 font-medium">Chatting with AI Tutor</div>
        {!conversationId && subjects.length > 0 && (
          <select
            aria-label="Filter by subject"
            className="text-sm px-3 py-1.5 bg-white border rounded-md text-gray-700"
            value={selectedSubject}
            onChange={(e) => setSelectedSubject(e.target.value)}
            disabled={loading || !!selectedDocument}
          >
            <option value="">All Subjects</option>
            {subjects.map((subj) => (
              <option key={subj.id} value={subj.id}>
                {subj.name}
              </option>
            ))}
          </select>
        )}
      </div>

      {/* Messages */}
      <div className="flex-1 overflow-y-auto p-6 space-y-6">
        {messages.length === 0 ? (
          <div className="h-full flex items-center justify-center text-gray-400">
            Send a message to start the conversation...
          </div>
        ) : (
          messages.map((msg, i) => {
            const isUser = msg.role === "user";
            const isSystem = msg.role === "system";
            if (isSystem) {
              return (
                <div key={i} role="alert" className="flex items-start gap-3 p-4 rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm">
                  <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
                  <span>{msg.content}</span>
                </div>
              );
            }
            if (!isUser && !msg.content && loading && i === messages.length - 1) {
              return null;
            }
            return (
              <div key={i} className={`flex gap-4 ${isUser ? "flex-row-reverse" : ""}`}>
                <div className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${
                  isUser ? "bg-blue-600 text-white" : "bg-emerald-600 text-white"
                }`}>
                  {isUser ? <UserIcon className="w-5 h-5" /> : <Bot className="w-5 h-5" />}
                </div>
                <div className={`max-w-[80%] rounded-2xl p-4 ${
                  isUser ? "bg-blue-600 text-white rounded-tr-none" : "bg-gray-100 text-gray-900 rounded-tl-none"
                }`}>
                  <div className={isUser ? "text-white" : "text-sm leading-relaxed space-y-2 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5 [&_pre]:bg-gray-900 [&_pre]:text-gray-100 [&_pre]:p-3 [&_pre]:rounded-lg [&_pre]:overflow-x-auto [&_code]:bg-gray-200/70 [&_code]:px-1 [&_code]:rounded [&_pre_code]:bg-transparent [&_pre_code]:p-0"}>
                    {isUser ? msg.content : <ReactMarkdown>{msg.content}</ReactMarkdown>}
                  </div>
                  {msg.sources && msg.sources.length > 0 && (
                    <div className="mt-4 pt-3 border-t border-gray-200">
                      <p className="text-xs font-bold text-gray-500 uppercase mb-2">Sources</p>
                      <div className="space-y-1">
                        {msg.sources.map((s, idx) => (
                          <div key={idx} className="flex items-center gap-1 text-xs text-gray-600 bg-white/50 p-1.5 rounded">
                            <FileText className="w-3 h-3 text-blue-500" />
                            <span className="truncate max-w-[200px]">{s.document_name}</span>
                            {s.page_number != null && <span className="text-gray-400">pg. {s.page_number}</span>}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            );
          })
        )}
        {loading && !messages[messages.length - 1]?.content && (
          <div className="flex gap-4">
             <div className="w-8 h-8 rounded-full bg-emerald-600 text-white flex items-center justify-center shrink-0">
               <Bot className="w-5 h-5" />
             </div>
             <div className="bg-gray-100 rounded-2xl rounded-tl-none p-4 flex items-center gap-2">
               <div className="w-2 h-2 bg-gray-400 rounded-full animate-bounce"></div>
               <div className="w-2 h-2 bg-gray-400 rounded-full animate-bounce delay-75"></div>
               <div className="w-2 h-2 bg-gray-400 rounded-full animate-bounce delay-150"></div>
             </div>
          </div>
        )}
        <div ref={messagesEndRef} />
      </div>

      {/* Input */}
      <div className="p-4 bg-white border-t">
        <form onSubmit={handleSend} className="flex gap-2">
          <input
            type="text"
            className="flex-1 px-4 py-3 bg-gray-50 border rounded-full focus:outline-none focus:ring-2 focus:ring-blue-500"
            placeholder="Ask about your study materials..."
            value={input}
            onChange={(e) => setInput(e.target.value)}
            disabled={loading}
          />
          <Button type="submit" disabled={loading || !input.trim()} size="icon" className="rounded-full w-12 h-12">
            <Send className="w-5 h-5" />
          </Button>
        </form>
      </div>
    </div>
  );
}
