import React from "react";
import { AlertTriangle, RefreshCw, Upload } from "lucide-react";

interface PdfErrorBoundaryProps {
  children: React.ReactNode;
  onUploadFallback?: (file: File) => void;
}

interface PdfErrorBoundaryState {
  error: Error | null;
}

export class PdfErrorBoundary extends React.Component<
  PdfErrorBoundaryProps,
  PdfErrorBoundaryState
> {
  state: PdfErrorBoundaryState = { error: null };
  private fileRef = React.createRef<HTMLInputElement>();

  static getDerivedStateFromError(error: Error): PdfErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error("PDF Studio caught runtime error:", error, info);
  }

  render() {
    if (!this.state.error) {
      return this.props.children;
    }

    return (
      <div className="flex-1 h-full flex items-center justify-center p-6 bg-[#F6F7F9] dark:bg-[#0E1117]">
        <div className="max-w-md w-full rounded-2xl bg-white dark:bg-[#11161F] border border-slate-200 dark:border-slate-800 shadow-lg p-6 text-center space-y-4">
          <div className="w-11 h-11 mx-auto rounded-full bg-amber-100 dark:bg-amber-950/50 text-amber-600 dark:text-amber-400 flex items-center justify-center">
            <AlertTriangle className="w-5 h-5" />
          </div>
          <div className="space-y-1">
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              PDF Viewer Recovery
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              {this.state.error.message || "An unexpected error occurred while displaying this PDF."}
            </p>
          </div>
          <div className="flex items-center justify-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => this.setState({ error: null })}
              className="min-h-[38px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-1.5"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Retry Viewer</span>
            </button>
            {this.props.onUploadFallback && (
              <>
                <button
                  type="button"
                  onClick={() => this.fileRef.current?.click()}
                  className="min-h-[38px] px-3.5 rounded-xl bg-[#254EDB] text-white text-xs font-semibold hover:bg-[#1E40AF] flex items-center gap-1.5"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Upload Another PDF</span>
                </button>
                <input
                  ref={this.fileRef}
                  type="file"
                  accept="application/pdf,.pdf"
                  className="sr-only"
                  onChange={async (e) => {
                    const input = e.currentTarget;
                    const f = input.files?.[0];
                    if (f && this.props.onUploadFallback) {
                      this.setState({ error: null });
                      await Promise.resolve(this.props.onUploadFallback(f));
                    }
                    input.value = "";
                  }}
                />
              </>
            )}
          </div>
        </div>
      </div>
    );
  }
}
