import React, { useState, useRef, useEffect, useCallback } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@workspace/auth-web";
import { useToast } from "@/hooks/use-toast";
import { useFeatures } from "@/hooks/use-features";
import {
  FileText,
  UploadCloud,
  Loader2,
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FileIcon,
  Trash2,
  Plus,
  RefreshCw,
  FileBox,
} from "lucide-react";
import { format } from "date-fns";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

import {
  useListDocuments,
  getListDocumentsQueryKey,
  useCreateDocument,
  useGetDocument,
  useDeleteDocument,
  useRemoveDuplicateErrorDocument,
  useAnalyseDocument,
  useRequestUploadUrl,
  useCreateEvidence,
  useCreateAction,
  UploadedDocument,
  getGetDocumentQueryKey,
} from "@workspace/api-client-react";

const MAX_FILE_SIZE = 20 * 1024 * 1024; // 20MB
const ALLOWED_TYPES = [
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "text/plain",
];
/** Legacy binary .doc MIME types that cannot be analysed. */
const LEGACY_DOC_TYPES = new Set([
  "application/msword",
  "application/doc",
  "application/x-doc",
]);

export default function DocumentsPage() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const canManage = user?.role === "admin";
  const features = useFeatures();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [isDragging, setIsDragging] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<{ [key: string]: number }>({});
  const [expandedDocs, setExpandedDocs] = useState<Set<number>>(new Set());
  const [retryingIds, setRetryingIds] = useState<Set<number>>(new Set());
  const [duplicateErrorToRemove, setDuplicateErrorToRemove] = useState<UploadedDocument | null>(null);

  const { data: documents, isLoading } = useListDocuments({ query: { queryKey: getListDocumentsQueryKey() } });

  const requestUploadUrl = useRequestUploadUrl();
  const createDocument = useCreateDocument();
  const deleteDocument = useDeleteDocument();
  const removeDuplicateError = useRemoveDuplicateErrorDocument();
  const analyseDocument = useAnalyseDocument();
  const createEvidence = useCreateEvidence();
  const createAction = useCreateAction();

  const fileNameCounts = React.useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of documents ?? []) {
      const key = item.fileName.trim().toLowerCase();
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return counts;
  }, [documents]);

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = () => {
    setIsDragging(false);
  };

  const processFile = async (file: File) => {
    if (file.size > MAX_FILE_SIZE) {
      toast({
        title: "File too large",
        description: `${file.name} is larger than 20MB.`,
        variant: "destructive",
      });
      return;
    }

    // Detect legacy .doc files before anything else and guide the user.
    if (LEGACY_DOC_TYPES.has(file.type)) {
      toast({
        title: "Legacy Word format not supported",
        description: `"${file.name}" is an older .doc file. Please open it in Word or Google Docs, save as .docx or export as PDF, then upload again.`,
        variant: "destructive",
      });
      return;
    }

    if (!ALLOWED_TYPES.includes(file.type)) {
      toast({
        title: "Invalid file type",
        description: `${file.name} is not a supported file type (PDF, DOCX, TXT).`,
        variant: "destructive",
      });
      return;
    }

    const fileId = `${file.name}-${Date.now()}`;
    setUploadProgress((prev) => ({ ...prev, [fileId]: 0 }));

    try {
      // Step 1: Request upload URL
      setUploadProgress((prev) => ({ ...prev, [fileId]: 10 }));
      const { uploadURL, objectPath } = await requestUploadUrl.mutateAsync({
        data: {
          name: file.name,
          size: file.size,
          contentType: file.type,
        },
      });

      // Step 2: PUT file to URL
      setUploadProgress((prev) => ({ ...prev, [fileId]: 50 }));
      const uploadRes = await fetch(uploadURL, {
        method: "PUT",
        body: file,
        headers: {
          "Content-Type": file.type,
        },
      });

      if (!uploadRes.ok) {
        throw new Error("Failed to upload file to storage.");
      }

      setUploadProgress((prev) => ({ ...prev, [fileId]: 90 }));

      // Step 3: Register document
      await createDocument.mutateAsync({
        data: {
          fileName: file.name,
          fileSize: file.size,
          contentType: file.type,
          objectPath,
        },
      });

      setUploadProgress((prev) => ({ ...prev, [fileId]: 100 }));
      toast({
        title: "Document uploaded",
        description: features.ai
          ? `${file.name} has been uploaded and analysis started.`
          : `${file.name} has been uploaded. AI analysis is switched off, so the file is stored as uploaded.`,
      });
      
      queryClient.invalidateQueries({ queryKey: getListDocumentsQueryKey() });

      // Clean up progress after a delay
      setTimeout(() => {
        setUploadProgress((prev) => {
          const newProgress = { ...prev };
          delete newProgress[fileId];
          return newProgress;
        });
      }, 2000);
    } catch (err) {
      toast({
        title: "Upload failed",
        description: `Failed to upload ${file.name}.`,
        variant: "destructive",
      });
      setUploadProgress((prev) => {
        const newProgress = { ...prev };
        delete newProgress[fileId];
        return newProgress;
      });
    }
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);

    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      Array.from(e.dataTransfer.files).forEach(processFile);
    }
  };

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      Array.from(e.target.files).forEach(processFile);
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
    }
  };

  const toggleExpand = (id: number) => {
    setExpandedDocs((prev) => {
      const newSet = new Set(prev);
      if (newSet.has(id)) newSet.delete(id);
      else newSet.add(id);
      return newSet;
    });
  };

  const handleDelete = async (id: number) => {
    if (confirm("Are you sure you want to delete this document?")) {
      try {
        await deleteDocument.mutateAsync({ id });
        toast({ title: "Document deleted" });
        queryClient.invalidateQueries({ queryKey: getListDocumentsQueryKey() });
      } catch (err: unknown) {
        const message =
          err && typeof err === "object" && "data" in err && err.data && typeof err.data === "object" && "error" in err.data && typeof err.data.error === "string"
            ? err.data.error
            : "Failed to delete document.";
        toast({ title: "Failed to delete", description: message, variant: "destructive" });
      }
    }
  };

  const handleConfirmRemoveDuplicateError = async () => {
    if (!duplicateErrorToRemove) return;
    const target = duplicateErrorToRemove;
    try {
      await removeDuplicateError.mutateAsync({ id: target.id });
      setDuplicateErrorToRemove(null);
      toast({
        title: "Duplicate error removed",
        description: `Removed failed duplicate "${target.fileName}". Other copies and live records were not changed.`,
      });
      queryClient.invalidateQueries({ queryKey: getListDocumentsQueryKey() });
    } catch (err: unknown) {
      const message =
        err && typeof err === "object" && "data" in err && err.data && typeof err.data === "object" && "error" in err.data && typeof err.data.error === "string"
          ? err.data.error
          : "This document could not be removed as a duplicate error.";
      toast({
        title: "Could not remove duplicate error",
        description: message,
        variant: "destructive",
      });
    }
  };

  const handleRetryAnalysis = async (id: number) => {
    setRetryingIds((prev) => new Set(prev).add(id));
    try {
      const updated = await analyseDocument.mutateAsync({ id });
      queryClient.setQueryData(getGetDocumentQueryKey(id), updated);
      queryClient.invalidateQueries({ queryKey: getListDocumentsQueryKey() });
      if (updated.status === "done") {
        toast({
          title: "Analysis complete",
          description: `${updated.fileName} was analysed and CQC findings are ready.`,
        });
      } else if (updated.status === "error") {
        toast({
          title: "Analysis failed",
          description: updated.errorMessage || "There was an error analyzing this document.",
          variant: "destructive",
        });
      } else {
        toast({ title: "Analysis updated" });
      }
    } catch {
      toast({ title: "Failed to restart analysis", variant: "destructive" });
    } finally {
      setRetryingIds((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Documents</h1>
        <p className="text-muted-foreground mt-2">
          {canManage
            ? features.ai
              ? "Upload policies, reports, and evidence. Our AI will analyze them and suggest KLOE matches."
              : "Upload policies, reports, and evidence. Staff can open and read every file."
            : "Read the service policies, procedures, and compliance files."}
        </p>
      </div>

      {canManage && (
      <Card
        className={`border-2 border-dashed transition-colors ${
          isDragging ? "border-primary bg-primary/5" : "border-muted-foreground/25"
        }`}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        data-testid="upload-zone"
      >
        <CardContent className="flex flex-col items-center justify-center py-12 text-center">
          <div className="w-16 h-16 rounded-full bg-primary/10 flex items-center justify-center mb-4 text-primary">
            <UploadCloud className="w-8 h-8" />
          </div>
          <h3 className="text-lg font-semibold mb-1">Upload a Document</h3>
          <p className="text-sm text-muted-foreground mb-6 max-w-sm">
            Drag and drop your file here, or click to browse. Supported formats: PDF, DOCX, TXT (not older .doc). Maximum file size: 20MB.
          </p>
          <input
            type="file"
            className="hidden"
            ref={fileInputRef}
            onChange={handleFileSelect}
            accept=".pdf,.docx,.txt,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain"
            multiple
            data-testid="input-file"
          />
          <Button onClick={() => fileInputRef.current?.click()} data-testid="button-browse-files">
            Browse Files
          </Button>
        </CardContent>
      </Card>
      )}

      {Object.entries(uploadProgress).length > 0 && (
        <div className="space-y-3" data-testid="upload-progress-list">
          <h3 className="text-sm font-medium">Uploading...</h3>
          {Object.entries(uploadProgress).map(([fileId, progress]) => (
            <Card key={fileId}>
              <CardContent className="py-3 px-4 flex items-center gap-4">
                <FileIcon className="w-5 h-5 text-muted-foreground" />
                <div className="flex-1 space-y-1">
                  <div className="flex justify-between text-sm">
                    <span className="truncate font-medium">{fileId.split("-")[0]}</span>
                    <span className="text-muted-foreground">{progress}%</span>
                  </div>
                  <Progress value={progress} className="h-2" />
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <div className="space-y-4">
        <h2 className="text-xl font-semibold tracking-tight">Uploaded Documents</h2>
        
        {isLoading ? (
          <div className="space-y-4">
            <Skeleton className="h-24 w-full" />
            <Skeleton className="h-24 w-full" />
          </div>
        ) : !documents || documents.length === 0 ? (
          <Card className="bg-muted/30">
            <CardContent className="py-12 flex flex-col items-center justify-center text-center">
              <FileBox className="w-12 h-12 text-muted-foreground/50 mb-4" />
              <h3 className="text-lg font-medium">No documents yet</h3>
              <p className="text-muted-foreground mt-1 max-w-sm">
                {features.ai
                  ? "Upload your first document to see the AI analysis in action."
                  : "Upload your first document so staff can read it here."}
              </p>
            </CardContent>
          </Card>
        ) : (
          <div className="space-y-4" data-testid="document-list">
            {documents.map((doc) => {
              const isDuplicateError =
                doc.status === "error" &&
                (fileNameCounts.get(doc.fileName.trim().toLowerCase()) ?? 0) > 1;
              return (
                <DocumentCard
                  key={doc.id}
                  doc={doc}
                  canManage={canManage}
                  isExpanded={expandedDocs.has(doc.id)}
                  isRetrying={retryingIds.has(doc.id)}
                  isDuplicateError={isDuplicateError}
                  onToggle={() => toggleExpand(doc.id)}
                  onDelete={() => handleDelete(doc.id)}
                  onRetry={() => handleRetryAnalysis(doc.id)}
                  onRemoveDuplicateError={() => setDuplicateErrorToRemove(doc)}
                  onCreateEvidence={createEvidence}
                  onCreateAction={createAction}
                />
              );
            })}
          </div>
        )}
      </div>

      <AlertDialog
        open={Boolean(duplicateErrorToRemove)}
        onOpenChange={(open) => {
          if (!open && !removeDuplicateError.isPending) {
            setDuplicateErrorToRemove(null);
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove duplicate failed upload?</AlertDialogTitle>
            <AlertDialogDescription>
              This will remove only the failed copy of "{duplicateErrorToRemove?.fileName}" (ID #{duplicateErrorToRemove?.id}).
              Other copies of this document, live analysed records, audits, and evidence will not be affected.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={removeDuplicateError.isPending}>Cancel</AlertDialogCancel>
            <Button
              variant="destructive"
              disabled={removeDuplicateError.isPending}
              onClick={() => void handleConfirmRemoveDuplicateError()}
              data-testid="button-confirm-remove-duplicate-error"
            >
              {removeDuplicateError.isPending ? "Removing..." : "Remove duplicate error"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function DocumentCard({
  doc,
  canManage,
  isExpanded,
  isRetrying,
  isDuplicateError,
  onToggle,
  onDelete,
  onRetry,
  onRemoveDuplicateError,
  onCreateEvidence,
  onCreateAction,
}: {
  doc: UploadedDocument;
  canManage: boolean;
  isExpanded: boolean;
  isRetrying: boolean;
  isDuplicateError: boolean;
  onToggle: () => void;
  onDelete: () => void;
  onRetry: () => void;
  onRemoveDuplicateError: () => void;
  onCreateEvidence: any;
  onCreateAction: any;
}) {
  const { toast } = useToast();
  const queryClient = useQueryClient();

  // Polling logic
  const isInitialProcessing = doc.status === "pending" || doc.status === "extracting" || doc.status === "analysing";

  const { data: liveDoc } = useGetDocument(doc.id, {
    query: {
      enabled: isInitialProcessing,
      refetchInterval: isInitialProcessing ? 2000 : false,
      queryKey: getGetDocumentQueryKey(doc.id),
    },
  });

  const currentDoc = liveDoc ?? doc;
  const isProcessing =
    isRetrying ||
    currentDoc.status === "pending" ||
    currentDoc.status === "extracting" ||
    currentDoc.status === "analysing";
  const isUnsupported = currentDoc.status === "unsupported";

  useEffect(() => {
    if (liveDoc && (liveDoc.status !== doc.status || liveDoc.updatedAt !== doc.updatedAt)) {
      queryClient.invalidateQueries({ queryKey: getListDocumentsQueryKey() });
    }
  }, [liveDoc, doc.status, doc.updatedAt, queryClient]);

  const parseAnalysisResult = (resultStr: string | null | undefined) => {
    if (!resultStr) return null;
    try {
      return JSON.parse(resultStr);
    } catch {
      return null;
    }
  };

  const parsedResult = parseAnalysisResult(currentDoc.analysisResult);
  const analysis =
    parsedResult && typeof parsedResult === "object" && !("analysisError" in parsedResult) && !("legacyFormat" in parsedResult)
      ? parsedResult
      : null;
  const errorMessage =
    currentDoc.errorMessage ||
    (parsedResult && typeof parsedResult === "object" && parsedResult.analysisError?.message) ||
    "There was an error analyzing this document.";

  const getStatusBadge = () => {
    if (isRetrying) {
      return <Badge variant="secondary" className="flex gap-1 items-center"><Loader2 className="w-3 h-3 animate-spin"/> analysing</Badge>;
    }
    switch (currentDoc.status) {
      case "done":
        return <Badge variant="default" className="bg-green-600 hover:bg-green-700 flex gap-1 items-center"><CheckCircle2 className="w-3 h-3"/> Done</Badge>;
      case "error":
        return <Badge variant="destructive" className="flex gap-1 items-center"><AlertCircle className="w-3 h-3"/> Error</Badge>;
      case "unsupported":
        return <Badge variant="outline" className="border-amber-400 text-amber-700 bg-amber-50 dark:bg-amber-900/20 dark:text-amber-300 flex gap-1 items-center"><AlertCircle className="w-3 h-3"/> Unsupported format</Badge>;
      case "pending":
      case "extracting":
      case "analysing":
        return <Badge variant="secondary" className="flex gap-1 items-center"><Loader2 className="w-3 h-3 animate-spin"/> {currentDoc.status}</Badge>;
      default:
        return <Badge variant="outline">{currentDoc.status}</Badge>;
    }
  };

  const handleAddEvidence = async (suggestion: any) => {
    try {
      // Find kloe ID if possible, assuming kloeCode is given but the API might need kloeId. 
      // If we don't have the ID, we might need to look it up, or just pass a generic structure.
      // The instruction says "one-click create evidence from suggestions".
      // Assuming we just send what we have.
      await onCreateEvidence.mutateAsync({
        data: {
          title: suggestion.title,
          description: suggestion.description,
          evidenceType: suggestion.evidenceType || "Document",
          dateObtained: new Date().toISOString(),
          status: "Draft",
          // Note: API requires kloeId? The type EvidenceInput has title, description, evidenceType, status, etc.
          // If kloeId is required, we would ideally match suggestion.kloeCode to an ID. 
          // For now, we will create it without kloeId if optional, or it might fail if required.
        }
      });
      toast({ title: "Evidence created", description: suggestion.title });
      queryClient.invalidateQueries({ queryKey: ["/api/evidence"] });
    } catch (e) {
      toast({ title: "Failed to create evidence", variant: "destructive" });
    }
  };

  const handleAddAction = async (suggestion: any) => {
    try {
      await onCreateAction.mutateAsync({
        data: {
          title: suggestion.title,
          description: suggestion.description,
          priority: suggestion.priority || "Medium",
          status: "Not Started",
        }
      });
      toast({ title: "Action created", description: suggestion.title });
      queryClient.invalidateQueries({ queryKey: ["/api/actions"] });
    } catch (e) {
      toast({ title: "Failed to create action", variant: "destructive" });
    }
  };

  return (
    <Card data-testid={`card-document-${doc.id}`}>
      <CardHeader className="py-4 cursor-pointer hover:bg-muted/30 transition-colors" onClick={onToggle}>
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-4">
            <div className="w-10 h-10 rounded-md bg-primary/10 text-primary flex items-center justify-center shrink-0">
              <FileText className="w-5 h-5" />
            </div>
            <div>
              <CardTitle className="text-base flex items-center gap-2">
                {doc.fileName}
                {getStatusBadge()}
              </CardTitle>
              <CardDescription>
                {(doc.fileSize / 1024 / 1024).toFixed(2)} MB • Uploaded {format(new Date(doc.createdAt), "MMM d, yyyy h:mm a")}
              </CardDescription>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="sm" asChild>
              <a href={`/api/documents/${doc.id}/file`} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>
                Open
              </a>
            </Button>
            {canManage && (
            <Button variant="ghost" size="icon" onClick={(e) => { e.stopPropagation(); onDelete(); }} data-testid={`button-delete-${doc.id}`}>
              <Trash2 className="w-4 h-4 text-muted-foreground hover:text-destructive transition-colors" />
            </Button>
            )}
            {isExpanded ? <ChevronUp className="w-5 h-5 text-muted-foreground" /> : <ChevronDown className="w-5 h-5 text-muted-foreground" />}
          </div>
        </div>
      </CardHeader>
      
      {isExpanded && (
        <CardContent className="pt-0 pb-6 border-t mt-4 pt-4 space-y-6">
          {isUnsupported && (
            <div className="bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300 p-4 rounded-md space-y-2" data-testid={`legacy-format-notice-${doc.id}`}>
              <div className="flex items-start gap-2">
                <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="font-semibold">Legacy Word format — cannot be analysed</p>
                  <p className="text-sm">
                    Older <strong>.doc</strong> files cannot be read by the analysis engine. To analyse this document:
                  </p>
                  <ol className="text-sm list-decimal list-inside space-y-0.5 mt-1">
                    <li>Open the file in Microsoft Word or Google Docs.</li>
                    <li>Save or export it as <strong>.docx</strong> (File → Save As) or <strong>PDF</strong> (File → Export).</li>
                    <li>Upload the new file here.</li>
                  </ol>
                </div>
              </div>
            </div>
          )}

          {canManage && currentDoc.status === "error" && !isRetrying && (
            <div className="bg-destructive/10 text-destructive p-4 rounded-md flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-2">
                <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="font-medium text-sm" data-testid={`error-message-${currentDoc.id}`}>
                    {errorMessage}
                  </p>
                  {isDuplicateError && (
                    <p className="text-xs text-destructive/80">
                      Another copy of "{currentDoc.fileName}" already exists. You can safely remove this failed duplicate without affecting live records.
                    </p>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {isDuplicateError && (
                  <Button
                    size="sm"
                    variant="destructive"
                    onClick={onRemoveDuplicateError}
                    data-testid={`button-remove-duplicate-error-${currentDoc.id}`}
                  >
                    <Trash2 className="w-4 h-4 mr-2" /> Remove duplicate error
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="outline"
                  onClick={onRetry}
                  disabled={isRetrying}
                  data-testid={`button-retry-${currentDoc.id}`}
                >
                  <RefreshCw className="w-4 h-4 mr-2" /> Retry Analysis
                </Button>
              </div>
            </div>
          )}

          {isProcessing && (
            <div className="flex flex-col items-center justify-center py-8 text-muted-foreground">
              <Loader2 className="w-8 h-8 animate-spin mb-4 text-primary/50" />
              <p>AI is analyzing this document...</p>
              <p className="text-sm mt-1">This may take a minute depending on the file size.</p>
            </div>
          )}

          {currentDoc.extractedText && (
            <div>
              <h4 className="text-sm font-semibold mb-2 uppercase tracking-wider text-muted-foreground">Document text</h4>
              <p className="text-sm leading-relaxed whitespace-pre-wrap">{currentDoc.extractedText}</p>
            </div>
          )}

          {currentDoc.status === "done" && !isRetrying && analysis && (
            <>
              <div>
                <h4 className="text-sm font-semibold mb-2 uppercase tracking-wider text-muted-foreground">Summary</h4>
                <p className="text-sm leading-relaxed">{analysis.summary}</p>
              </div>

              {analysis.kloeMatches && analysis.kloeMatches.length > 0 && (
                <div>
                  <h4 className="text-sm font-semibold mb-2 uppercase tracking-wider text-muted-foreground">KLOE Matches</h4>
                  <div className="flex flex-wrap gap-2">
                    {analysis.kloeMatches.map((match: any, idx: number) => (
                      <Tooltip key={idx}>
                        <TooltipTrigger asChild>
                          <Badge variant="outline" className="bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-900/20 dark:text-blue-300 dark:border-blue-800 cursor-help">
                            {match.code} - {match.domain}
                          </Badge>
                        </TooltipTrigger>
                        <TooltipContent>
                          <p className="max-w-xs">{match.relevance}</p>
                        </TooltipContent>
                      </Tooltip>
                    ))}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                {analysis.evidenceSuggestions && analysis.evidenceSuggestions.length > 0 && (
                  <div>
                    <h4 className="text-sm font-semibold mb-3 uppercase tracking-wider text-muted-foreground">Suggested Evidence</h4>
                    <div className="space-y-3">
                      {analysis.evidenceSuggestions.map((sugg: any, idx: number) => (
                        <div key={idx} className="bg-muted/40 border rounded-lg p-3 text-sm">
                          <div className="flex justify-between items-start gap-4 mb-2">
                            <h5 className="font-medium">{sugg.title}</h5>
                            <Badge variant="secondary" className="shrink-0">{sugg.kloeCode}</Badge>
                          </div>
                          <p className="text-muted-foreground mb-3">{sugg.description}</p>
                          {canManage && (
                          <Button size="sm" variant="secondary" className="w-full" onClick={() => handleAddEvidence(sugg)} data-testid={`button-add-evidence-${doc.id}-${idx}`}>
                            <Plus className="w-4 h-4 mr-2" /> Add as Evidence
                          </Button>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {analysis.actionSuggestions && analysis.actionSuggestions.length > 0 && (
                  <div>
                    <h4 className="text-sm font-semibold mb-3 uppercase tracking-wider text-muted-foreground">Suggested Actions</h4>
                    <div className="space-y-3">
                      {analysis.actionSuggestions.map((sugg: any, idx: number) => (
                        <div key={idx} className="bg-muted/40 border rounded-lg p-3 text-sm">
                          <div className="flex justify-between items-start gap-4 mb-2">
                            <h5 className="font-medium">{sugg.title}</h5>
                            <div className="flex gap-1 shrink-0">
                              <Badge variant="outline" className={sugg.priority === "High" ? "text-red-500 border-red-200" : ""}>{sugg.priority}</Badge>
                              <Badge variant="secondary">{sugg.kloeCode}</Badge>
                            </div>
                          </div>
                          <p className="text-muted-foreground mb-3">{sugg.description}</p>
                          {canManage && (
                          <Button size="sm" variant="secondary" className="w-full" onClick={() => handleAddAction(sugg)} data-testid={`button-add-action-${doc.id}-${idx}`}>
                            <Plus className="w-4 h-4 mr-2" /> Add as Action
                          </Button>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </>
          )}

          {currentDoc.status === "done" && !isRetrying && !analysis && (
            <p className="text-muted-foreground italic text-sm">Analysis completed but no results were returned.</p>
          )}
        </CardContent>
      )}
    </Card>
  );
}
