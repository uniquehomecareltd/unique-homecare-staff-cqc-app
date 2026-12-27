import { useRef, useState } from "react";
import {
  useListQuestionnaireEvidenceFiles,
  getListQuestionnaireEvidenceFilesQueryKey,
  useSaveQuestionnaireEvidenceFile,
  useDeleteQuestionnaireEvidenceFile,
  useRequestUploadUrl,
  getEvidenceFileDownloadUrl,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Paperclip, Trash2, Download, Loader2, UploadCloud, FileText, FileImage, File } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";

const ACCEPTED = [
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "image/jpeg",
  "image/png",
  "image/webp",
  "text/plain",
  "text/csv",
];

const MAX_MB = 20;
const MAX_BYTES = MAX_MB * 1024 * 1024;

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function fileIcon(type: string) {
  if (type.startsWith("image/")) return <FileImage className="w-4 h-4 text-blue-500" />;
  if (type === "application/pdf") return <FileText className="w-4 h-4 text-rose-500" />;
  return <File className="w-4 h-4 text-slate-400" />;
}

interface Props {
  questionnaireId: number;
  questionId: number;
}

export function EvidenceUploader({ questionnaireId, questionId }: Props) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [dragOver, setDragOver] = useState(false);

  const { data: files = [], isLoading } = useListQuestionnaireEvidenceFiles(
    questionnaireId,
    { questionId },
    { query: { refetchOnWindowFocus: false, queryKey: getListQuestionnaireEvidenceFilesQueryKey(questionnaireId, { questionId }) } }
  );

  const requestUploadUrl = useRequestUploadUrl();
  const saveFile = useSaveQuestionnaireEvidenceFile();
  const deleteFile = useDeleteQuestionnaireEvidenceFile();

  const invalidateFiles = () =>
    queryClient.invalidateQueries({
      predicate: q => String(q.queryKey[0]).includes(`questionnaires/${questionnaireId}/evidence-files`),
    });

  const handleFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const file = fileList[0];

    if (!ACCEPTED.includes(file.type)) {
      toast({ title: "Unsupported file type", description: "Allowed: PDF, Word, Excel, images, CSV, text", variant: "destructive" });
      return;
    }
    if (file.size > MAX_BYTES) {
      toast({ title: `File too large`, description: `Maximum size is ${MAX_MB} MB`, variant: "destructive" });
      return;
    }

    setUploading(true);
    try {
      // 1. Get presigned upload URL
      const { uploadURL, objectPath } = await new Promise<{ uploadURL: string; objectPath: string }>((resolve, reject) => {
        requestUploadUrl.mutate(
          { data: { name: file.name, size: file.size, contentType: file.type } },
          { onSuccess: resolve, onError: reject }
        );
      });

      // 2. Upload directly to object storage
      const uploadRes = await fetch(uploadURL, {
        method: "PUT",
        headers: { "Content-Type": file.type },
        body: file,
      });
      if (!uploadRes.ok) throw new Error(`Upload failed: ${uploadRes.status}`);

      // 3. Save metadata
      await new Promise<void>((resolve, reject) => {
        saveFile.mutate(
          {
            id: questionnaireId,
            data: {
              questionId,
              objectPath,
              fileName: file.name,
              fileType: file.type,
              fileSize: file.size,
            },
          },
          {
            onSuccess: () => { invalidateFiles(); resolve(); },
            onError: reject,
          }
        );
      });

      toast({ title: "Evidence uploaded", description: file.name });
    } catch (err) {
      toast({ title: "Upload failed", description: err instanceof Error ? err.message : "Unknown error", variant: "destructive" });
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleDownload = async (fileId: number) => {
    try {
      const data = await getEvidenceFileDownloadUrl(questionnaireId, fileId);
      window.open(data.downloadUrl, "_blank");
    } catch {
      toast({ title: "Download failed", variant: "destructive" });
    }
  };

  const handleDelete = (fileId: number, fileName: string) => {
    deleteFile.mutate(
      { id: questionnaireId, fileId },
      {
        onSuccess: () => { invalidateFiles(); toast({ title: `Removed ${fileName}` }); },
        onError: () => toast({ title: "Delete failed", variant: "destructive" }),
      }
    );
  };

  return (
    <div className="space-y-3">
      {/* File list */}
      {isLoading ? (
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <Loader2 className="w-3 h-3 animate-spin" /> Loading files…
        </div>
      ) : files.length > 0 ? (
        <div className="space-y-1.5">
          {files.map(f => (
            <div
              key={f.id}
              className="flex items-center gap-2 bg-muted/40 border rounded-lg px-3 py-2 text-sm group"
            >
              {fileIcon(f.fileType)}
              <span className="flex-1 min-w-0 truncate font-medium text-xs">{f.fileName}</span>
              <span className="text-xs text-muted-foreground shrink-0">{formatBytes(f.fileSize)}</span>
              <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                <button
                  type="button"
                  onClick={() => handleDownload(f.id)}
                  className="p-1 rounded hover:bg-background transition-colors text-muted-foreground hover:text-foreground"
                  title="Download"
                >
                  <Download className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => handleDelete(f.id, f.fileName)}
                  className="p-1 rounded hover:bg-background transition-colors text-muted-foreground hover:text-rose-500"
                  title="Remove"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      ) : null}

      {/* Drop zone / upload button */}
      <div
        className={cn(
          "relative border-2 border-dashed rounded-lg transition-colors",
          dragOver ? "border-primary bg-primary/5" : "border-border/60 hover:border-primary/40 hover:bg-muted/30",
          uploading && "pointer-events-none opacity-60"
        )}
        onDragOver={e => { e.preventDefault(); setDragOver(true); }}
        onDragLeave={() => setDragOver(false)}
        onDrop={e => { e.preventDefault(); setDragOver(false); handleFiles(e.dataTransfer.files); }}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept={ACCEPTED.join(",")}
          className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
          onChange={e => handleFiles(e.target.files)}
          disabled={uploading}
        />
        <div className="flex flex-col items-center justify-center gap-1.5 py-4 px-4 text-center pointer-events-none">
          {uploading ? (
            <>
              <Loader2 className="w-5 h-5 animate-spin text-primary" />
              <p className="text-xs text-muted-foreground">Uploading…</p>
            </>
          ) : (
            <>
              <UploadCloud className={cn("w-5 h-5", dragOver ? "text-primary" : "text-muted-foreground")} />
              <p className="text-xs text-muted-foreground">
                <span className="font-medium text-foreground">Click or drag to upload</span> evidence
              </p>
              <p className="text-xs text-muted-foreground/70">PDF, Word, Excel, images — up to {MAX_MB} MB</p>
            </>
          )}
        </div>
      </div>

      <div className="flex items-center gap-2">
        <Paperclip className="w-3 h-3 text-muted-foreground" />
        <p className="text-xs text-muted-foreground">
          {files.length === 0
            ? "No files attached — upload policies, training records, or photos as evidence"
            : `${files.length} file${files.length !== 1 ? "s" : ""} attached`}
        </p>
      </div>
    </div>
  );
}
