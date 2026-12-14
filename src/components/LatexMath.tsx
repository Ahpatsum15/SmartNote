import React, { useEffect, useRef } from "react";
import katex from "katex";
import "katex/dist/katex.min.css";

interface LatexMathProps {
  math: string;
  displayMode?: boolean;
  className?: string;
}

export const LatexMath: React.FC<LatexMathProps> = ({
  math,
  displayMode = false,
  className = "",
}) => {
  const containerRef = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    try {
      katex.render(math.trim(), el, {
        displayMode,
        throwOnError: false,
        strict: false,
        output: "htmlAndMathml",
      });
    } catch {
      el.textContent = math;
    }
  }, [math, displayMode]);

  if (displayMode) {
    return (
      <div
        className={`my-3 py-2 px-3 overflow-x-auto text-center text-slate-900 dark:text-slate-100 ${className}`}
      >
        <span ref={containerRef} />
      </div>
    );
  }

  return (
    <span
      ref={containerRef}
      className={`inline-block align-baseline mx-0.5 text-slate-900 dark:text-slate-100 ${className}`}
    />
  );
};

export interface ExtractedMath {
  math: string;
  displayMode: boolean;
}

export function extractLatexExpressions(text: string): ExtractedMath[] {
  const results: ExtractedMath[] = [];
  if (!text) return results;

  // Replace block math first so inner single-$ won't double-match
  const withoutBlocks = text.replace(/\$\$([\s\S]+?)\$\$/g, (_m, expr: string) => {
    const trimmed = expr.trim();
    if (trimmed) results.push({ math: trimmed, displayMode: true });
    return " ";
  });

  const inlineRe = /\$(?!\s)([^$\n]+?)(?<!\s)\$/g;
  let match: RegExpExecArray | null;
  while ((match = inlineRe.exec(withoutBlocks)) !== null) {
    const trimmed = match[1].trim();
    // Skip pure currency numbers like $50 or $12.99
    if (/^\d+(?:[.,]\d+)?$/.test(trimmed)) continue;
    if (trimmed) results.push({ math: trimmed, displayMode: false });
  }

  return results;
}
