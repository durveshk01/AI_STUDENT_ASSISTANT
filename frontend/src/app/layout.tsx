import type { Metadata } from "next";
import "katex/dist/katex.min.css";
import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: "Study Assistant — AI Tutor, RAG Chat, Quizzes, Viva & Analytics",
    template: "%s | Study Assistant",
  },
  description:
    "Full-stack AI study workspace powered by Next.js, FastAPI, pgvector RAG, Google Gemini, KaTeX math rendering, Viva oral exam simulation, and Recharts analytics.",
  openGraph: {
    title: "AI-Powered Study Assistant",
    description:
      "Upload notes & PDFs, chat with RAG citations + LaTeX math, practice Viva oral exams, and track progress with live analytics.",
    type: "website",
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
