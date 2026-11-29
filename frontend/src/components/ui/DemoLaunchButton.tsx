"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { fetchApi } from "@/lib/api";
import { Play, Loader2 } from "lucide-react";

interface DemoLaunchButtonProps {
  label?: string;
  variant?: "default" | "outline" | "secondary" | "ghost";
  size?: "default" | "sm" | "lg";
  className?: string;
}

export function DemoLaunchButton({
  label = "Launch Live Demo",
  variant = "default",
  size = "lg",
  className = "",
}: DemoLaunchButtonProps) {
  const [loading, setLoading] = useState(false);
  const router = useRouter();

  const handleLaunch = async () => {
    if (loading) return;
    setLoading(true);
    try {
      const data = await fetchApi<{ access_token: string }>("/api/auth/demo-login", {
        method: "POST",
      });
      window.localStorage.setItem("token", data.access_token);
      router.push("/dashboard");
    } catch {
      router.push("/login");
    } finally {
      setLoading(false);
    }
  };

  return (
    <Button
      type="button"
      variant={variant}
      size={size}
      disabled={loading}
      onClick={handleLaunch}
      className={className}
    >
      {loading ? (
        <>
          <Loader2 className="w-4 h-4 mr-2 animate-spin" />
          Opening Demo...
        </>
      ) : (
        <>
          <Play className="w-4 h-4 mr-2 fill-current" />
          {label}
        </>
      )}
    </Button>
  );
}
