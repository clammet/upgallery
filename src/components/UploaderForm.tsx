import { useCallback, useEffect, useMemo, useState } from "react";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import {
  enabledUploadExpiryOptions,
  UPLOAD_EXPIRY_OPTIONS,
  type UploadExpiry,
} from "../../convex/lib/uploadExpiry";
import { useBeforeUnloadGuard } from "../hooks/useBeforeUnloadGuard";
import { useUpload } from "../hooks/useUpload";
import { clipboardImageFile } from "../lib/clipboard";
import { dropContainsDirectory } from "../lib/dropUpload";
import {
  fileNameWithMarkdownMode,
  shouldRenderTextAsMarkdown,
} from "../lib/media";
import { fileHasLocationMetadata } from "../lib/metadata";
import layout from "../styles/layout.module.css";
import styles from "../styles/uploader.module.css";
import { MarkdownToggle } from "./MarkdownToggle";

export function UploaderForm(props: {
  gallery: Doc<"galleries">;
  folderId: Id<"folders">;
  onUploaded: (entryId: Id<"entries">) => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [dropError, setDropError] = useState<string | null>(null);
  const [description, setDescription] = useState("");
  const [password, setPassword] = useState("");
  const [removeLocationData, setRemoveLocationData] = useState(false);
  const [unlisted, setUnlisted] = useState(false);
  const [expiry, setExpiry] = useState<UploadExpiry | "">("");
  const expiryEnabled = props.gallery.expiryEnabled === true;
  const enabledExpiries = enabledUploadExpiryOptions(props.gallery);
  const expiryOptions = UPLOAD_EXPIRY_OPTIONS.filter((option) =>
    enabledExpiries.includes(option.value),
  );
  // Reconcile a selection immediately if the owner changes the available choices.
  const selectedExpiry = expiryEnabled
    ? (expiryOptions.find((option) => option.value === expiry)?.value ??
      expiryOptions[0]?.value)
    : undefined;

  const [locationCheck, setLocationCheck] = useState<
    "idle" | "checking" | "found" | "not-found"
  >("idle");
  const [textPreview, setTextPreview] = useState<string | null>(null);
  const { upload, state: uploadState, reset: resetUpload } = useUpload();
  const uploading = uploadState.status === "uploading";
  const canSubmit =
    file !== null &&
    !uploading &&
    (!expiryEnabled || selectedExpiry !== undefined);
  const error =
    dropError ?? (uploadState.status === "failed" ? uploadState.error : null);
  const fileName =
    uploadState.status === "complete" ? uploadState.name : file?.name;
  const selectFile = useCallback(
    (next: File, text: string | null = null) => {
      resetUpload();
      setDropError(null);
      setFile(next);
      setTextPreview(text);
    },
    [resetUpload],
  );
  useBeforeUnloadGuard(uploading);
  const previewUrl = useMemo(
    () => (file?.type.startsWith("image/") ? URL.createObjectURL(file) : null),
    [file],
  );
  const imageSelected =
    file !== null &&
    (file.type.startsWith("image/") ||
      /\.(?:avif|heic|heif|jpe?g|png|tiff?|webp)$/i.test(file.name));

  useEffect(() => {
    setRemoveLocationData(false);
    if (file === null || !imageSelected) {
      setLocationCheck("idle");
      return;
    }
    let active = true;
    setLocationCheck("checking");
    void fileHasLocationMetadata(file).then((hasLocation) => {
      if (active) setLocationCheck(hasLocation ? "found" : "not-found");
    });
    return () => {
      active = false;
    };
  }, [file, imageSelected]);

  useEffect(
    () => () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    },
    [previewUrl],
  );

  useEffect(() => {
    const onDragOver = (event: DragEvent) => event.preventDefault();
    const onDrop = (event: DragEvent) => {
      event.preventDefault();
      if (uploading) return;
      if (event.dataTransfer && dropContainsDirectory(event.dataTransfer)) {
        setDropError("Folders cannot be uploaded here.");
        return;
      }
      const dropped = event.dataTransfer?.files[0];
      if (dropped) selectFile(dropped);
    };
    const onPaste = (event: ClipboardEvent) => {
      if (
        uploading ||
        event.target instanceof HTMLTextAreaElement ||
        event.target instanceof HTMLInputElement
      ) {
        return;
      }
      const pastedFile = event.clipboardData?.files[0];
      if (pastedFile) {
        event.preventDefault();
        selectFile(
          pastedFile.type.startsWith("image/")
            ? clipboardImageFile(pastedFile)
            : pastedFile,
        );
        return;
      }
      const text = event.clipboardData?.getData("text/plain");
      if (text) {
        event.preventDefault();
        const name = `clipboard-${new Date().toISOString().replaceAll(":", "-")}.txt`;
        selectFile(
          new File([text], name, { type: "text/plain" }),
          text.slice(0, 500),
        );
      }
    };
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("drop", onDrop);
    window.addEventListener("paste", onPaste);
    return () => {
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("drop", onDrop);
      window.removeEventListener("paste", onPaste);
    };
  }, [selectFile, uploading]);

  return (
    <form
      className={styles.uploadForm}
      onSubmit={(event) => {
        event.preventDefault();
        if (!canSubmit) return;
        setDropError(null);
        void upload({
          file,
          galleryId: props.gallery._id,
          folderId: props.folderId,
          description,
          password,
          removeLocationData,
          unlisted,
          expiry: selectedExpiry,
        })
          .then((result) => {
            setFile(null);
            setDescription("");
            setPassword("");
            setRemoveLocationData(false);
            setUnlisted(false);
            setExpiry("");
            setTextPreview(null);
            props.onUploaded(result.entryId);
          })
          .catch(() => undefined);
      }}
    >
      <label className={styles.filePicker}>
        <span>Choose a file, drop it here, or paste</span>
        {fileName && <span>{fileName}</span>}
        <input
          type="file"
          disabled={uploading}
          onChange={(event) => {
            const selected = event.currentTarget.files?.[0];
            if (selected) selectFile(selected);
            // Allow choosing the same file again after a submission.
            event.currentTarget.value = "";
          }}
        />
      </label>
      {previewUrl ? (
        <img className={styles.preview} src={previewUrl} alt="Upload preview" />
      ) : null}
      {textPreview !== null ? (
        <>
          <div className={styles.clipboardOptions}>
            <small>Clipboard text preview</small>
            <MarkdownToggle
              checked={
                file !== null && shouldRenderTextAsMarkdown("text", file.name)
              }
              disabled={uploading}
              onChange={(markdown) => {
                setFile((current) =>
                  current === null
                    ? null
                    : new File(
                        [current],
                        fileNameWithMarkdownMode(current.name, markdown),
                        {
                          type: current.type,
                          lastModified: current.lastModified,
                        },
                      ),
                );
              }}
            />
          </div>
          <pre className={styles.textPreview}>{textPreview}</pre>
        </>
      ) : null}
      <label>
        Description
        <textarea
          disabled={uploading}
          value={description}
          onChange={(event) => setDescription(event.target.value)}
          rows={3}
        />
      </label>
      {expiryEnabled ? (
        <label>
          Expires in:
          <select
            value={selectedExpiry ?? ""}
            required
            disabled={uploading}
            onChange={(event) => setExpiry(event.target.value as UploadExpiry)}
          >
            {expiryOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          <small>
            {selectedExpiry === "never"
              ? "The file will not expire automatically."
              : "The file will be automatically deleted after this time."}
          </small>
        </label>
      ) : null}
      <label>
        Password <small>(optional)</small>
        <input
          type="password"
          disabled={uploading}
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
      </label>
      <label className={styles.checkboxLabel}>
        <input
          type="checkbox"
          disabled={uploading}
          checked={unlisted}
          onChange={(event) => setUnlisted(event.target.checked)}
        />
        <span>
          Unlisted <small>— only you can see it in the listing</small>
        </span>
      </label>
      {locationCheck === "checking" ? (
        <small className={styles.locationCheck}>
          Checking image for location data…
        </small>
      ) : null}
      {locationCheck === "found" ? (
        <label className={styles.checkboxLabel}>
          <input
            type="checkbox"
            disabled={uploading}
            checked={removeLocationData}
            onChange={(event) => setRemoveLocationData(event.target.checked)}
          />
          <span>remove location data</span>
        </label>
      ) : null}
      {error ? <p className={layout.formError}>{error}</p> : null}
      {uploadState.status === "uploading" ? (
        <div
          role="progressbar"
          aria-label="Uploading file"
          aria-valuenow={uploadState.percent}
        >
          <button className={styles.uploadProgress} type="submit" disabled>
            <span
              className={styles.progressFill}
              style={{ transform: `scaleX(${uploadState.percent / 100})` }}
            />
            {uploadState.percent === 100
              ? "100% uploaded · Saving…"
              : `Uploading ${uploadState.percent}%`}
          </button>
        </div>
      ) : (
        <button type="submit" disabled={!canSubmit}>
          {uploadState.status === "complete" ? "Complete" : "Submit"}
        </button>
      )}
    </form>
  );
}
