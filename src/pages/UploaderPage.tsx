import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { useMutation, useQuery } from "convex/react";
import { Eye, EyeOff, Info, LockKeyhole, MapPin, X } from "lucide-react";
import { useSearchParams } from "react-router-dom";
import { api } from "../../convex/_generated/api";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import { PageFrame } from "../components/PageFrame";
import { Dialog } from "../components/Dialog";
import { FileGlyph } from "../components/FileGlyph";
import { MediaThumbnail } from "../components/MediaThumbnail";
import {
  MediaViewer,
  shouldOpenMediaViewer,
  type MediaViewerItem,
} from "../components/MediaViewer";
import { TrashIcon } from "../components/ActionIcons";
import { UploaderForm } from "../components/UploaderForm";
import { ExpiryIndicator } from "../components/ExpiryIndicator";
import {
  completeFilesystemOperation,
  formatBytes,
  storageApi,
} from "../lib/files";
import { useDocumentTitle } from "../hooks/useDocumentTitle";
import { anonymousClaim } from "../lib/authClient";
import {
  metadataLocation,
  metadataRows,
  openStreetMapUrls,
  parseMetadataJson,
} from "../lib/metadata";
import { uploaderItemUrl } from "../lib/uploaderRoutes";
import { friendlyError } from "../lib/errors";
import { copyTextToClipboard } from "../lib/clipboard";
import {
  canToggleTextMarkdown,
  isHeifImage,
  shouldUseNativeHeifPreview,
} from "../lib/media";
import styles from "../styles/uploader.module.css";
import layout from "../styles/layout.module.css";

export function UploaderPage(props: {
  gallery: Doc<"galleries">;
  rootFolder: Doc<"folders">;
  routeRoot: string;
  canonicalOrigin?: string;
  canonicalRouteRoot?: string;
}) {
  const [searchParams, setSearchParams] = useSearchParams();
  const listing = useQuery(api.folders.list, {
    anonymousClaim: anonymousClaim(),
    galleryId: props.gallery._id,
    folderId: props.rootFolder._id,
  });
  const profile = useQuery(api.profiles.current, {
    anonymousClaim: anonymousClaim(),
  });
  const [metadataEntryId, setMetadataEntryId] =
    useState<Id<"entries"> | null>(null);
  const [thumbnailUrls, setThumbnailUrls] = useState<Record<string, string>>({});
  const [deleteEntryId, setDeleteEntryId] = useState<string | null>(null);
  const viewerEntryId = searchParams.get("item");
  const [notice, setNotice] = useState<string | null>(null);
  const viewerLookupTime = useMemo(() => Date.now(), [viewerEntryId]);
  const linkedEntry = useQuery(api.entries.getUploaderViewerEntry,
    viewerEntryId === null ? "skip" : {
      anonymousClaim: anonymousClaim(),
      galleryId: props.gallery._id,
      requestedEntryId: viewerEntryId,
      now: viewerLookupTime,
    },
  );
  useEffect(() => {
    const missingItem = viewerEntryId !== null && linkedEntry === null;
    if (!missingItem && searchParams.get("notice") !== "item-not-found") return;
    // Deleting the open file also makes its live lookup return null.
    if (!missingItem || viewerEntryId !== deleteEntryId) setNotice("Item not found");
    setSearchParams((current) => {
      const next = new URLSearchParams(current);
      next.delete("notice");
      if (missingItem) next.delete("item");
      return next;
    }, { replace: true });
  }, [deleteEntryId, linkedEntry, searchParams, setSearchParams, viewerEntryId]);
  const thumbnailRequest = useRef("");
  const createThumbnailTickets = useMutation(
    api.entries.createThumbnailTickets,
  );
  const createDownloadTicket = useMutation(api.entries.createDownloadTicket);
  const requestPreview = useMutation(api.entries.requestPreview);
  const setEntryMarkdownMode = useMutation(api.entries.setMarkdownMode);
  const renameEntry = useMutation(api.entries.rename);
  const removeStoredLocationData = useMutation(
    api.entries.removeLocationData,
  );
  const refreshStoredMetadata = useMutation(api.entries.refreshMetadata);
  const thumbnailEntryIds =
    listing?.entries
      .filter(
        (entry) =>
          entry.thumbnailKey !== undefined && !entry.passwordProtected,
      )
      .map((entry) => entry._id) ?? [];
  const metadataEntry =
    metadataEntryId === null
      ? undefined
      : listing?.entries.find((entry) => entry._id === metadataEntryId);
  const thumbnailRequestKey = `${props.gallery._id}:${props.rootFolder._id}:${thumbnailEntryIds.join(",")}`;
  const viewerItems = useMemo<MediaViewerItem[]>(
    () => {
      const entries = listing?.entries ?? [];
      const viewerEntries = linkedEntry && !entries.some((entry) => entry._id === linkedEntry._id)
        ? [...entries, linkedEntry] : entries;
      return viewerEntries.map((entry) => ({
        id: entry._id,
        title: entry.name,
        href: uploaderItemUrl(props.routeRoot, entry._id),
        mediaKind: entry.mediaKind,
        mimeType: entry.mimeType,
        canToggleMarkdown:
          entry.canDelete &&
          canToggleTextMarkdown(entry.mediaKind, entry.name),
        canRename: entry.canDelete,
        canDelete: entry.canDelete,
        passwordProtected: entry.passwordProtected,
        unlisted: entry.unlisted,
        expiresAt: entry.expiresAt,
        previewReady:
          !isHeifImage(entry.mimeType, entry.name) ||
          shouldUseNativeHeifPreview(entry.mimeType, entry.name) ||
          entry.previewKey !== undefined,
        previewError: entry.previewError,
        metadataJson: entry.metadataJson,
        uploader: entry.uploader,
      }));
    },
    [listing?.entries, linkedEntry, props.routeRoot],
  );
  const viewerIndex =
    viewerEntryId === null
      ? -1
      : viewerItems.findIndex((item) => item.id === viewerEntryId);
  const viewerItem = viewerIndex >= 0 ? viewerItems[viewerIndex] : undefined;
  const deleteItem = deleteEntryId === null
    ? undefined
    : viewerItems.find((item) => item.id === deleteEntryId && item.canDelete);
  useEffect(() => {
    // Keep the ID until the viewer URL has caught up with the removal.
    if (deleteEntryId !== null && !deleteItem && viewerEntryId !== deleteEntryId) {
      setDeleteEntryId(null);
    }
  }, [deleteEntryId, deleteItem, viewerEntryId]);
  const setViewerEntry = useCallback(
    (entryId: string | null, replace: boolean) => {
      setSearchParams(
        (current) => {
          const next = new URLSearchParams(current);
          if (entryId === null) next.delete("item");
          else next.set("item", entryId);
          return next;
        },
        { replace },
      );
    },
    [setSearchParams],
  );
  const copyViewerLink = useCallback(
    async (item: MediaViewerItem) => {
      const canonicalOrigin = props.canonicalOrigin ?? window.location.origin;
      const canonicalRouteRoot = props.canonicalRouteRoot ?? props.routeRoot;
      const url = new URL(canonicalRouteRoot, canonicalOrigin);
      url.searchParams.set("item", item.id);
      await copyTextToClipboard(url.toString());
    },
    [props.canonicalOrigin, props.canonicalRouteRoot, props.routeRoot],
  );
  useDocumentTitle(
    viewerItem !== undefined
      ? `${props.gallery.name} - ${viewerItem.title}`
      : props.gallery.name,
  );
  const resolveViewerSource = useCallback(
    async (item: MediaViewerItem, suppliedPassword?: string) => {
      if (
        isHeifImage(item.mimeType, item.title) &&
        !shouldUseNativeHeifPreview(item.mimeType, item.title)
      ) {
        const result = await requestPreview({
          anonymousClaim: anonymousClaim(),
          galleryId: props.gallery._id,
          entryId: item.id as Id<"entries">,
          password: suppliedPassword || undefined,
        });
        if (result.status === "pending") return null;
        if (!("token" in result) || result.token === undefined) {
          throw new Error("Preview ticket was not created");
        }
        return storageApi(
          `/api/storage/files/${item.id}?ticket=${encodeURIComponent(result.token)}`,
        );
      }
      const { token } = await createDownloadTicket({
        anonymousClaim: anonymousClaim(),
        galleryId: props.gallery._id,
        entryId: item.id as Id<"entries">,
        password: suppliedPassword || undefined,
        disposition: "inline",
      });
      return storageApi(
        `/api/storage/files/${item.id}?ticket=${encodeURIComponent(token)}`,
      );
    },
    [createDownloadTicket, props.gallery._id, requestPreview],
  );
  const resolveViewerDownload = useCallback(
    async (item: MediaViewerItem, suppliedPassword?: string) => {
      const { token } = await createDownloadTicket({
        anonymousClaim: anonymousClaim(),
        galleryId: props.gallery._id,
        entryId: item.id as Id<"entries">,
        password: suppliedPassword || undefined,
        disposition: "attachment",
      });
      return storageApi(
        `/api/storage/files/${item.id}?ticket=${encodeURIComponent(token)}`,
      );
    },
    [createDownloadTicket, props.gallery._id],
  );
  const changeViewerMarkdownMode = useCallback(
    async (item: MediaViewerItem, markdown: boolean) => {
      await setEntryMarkdownMode({
        anonymousClaim: anonymousClaim(),
        entryId: item.id as Id<"entries">,
        markdown,
      });
    },
    [setEntryMarkdownMode],
  );
  const changeViewerTitle = useCallback(
    async (item: MediaViewerItem, title: string, password?: string) => {
      const result = await renameEntry({
        anonymousClaim: anonymousClaim(),
        galleryId: props.gallery._id,
        entryId: item.id as Id<"entries">,
        name: title,
        password,
      });
      await completeFilesystemOperation(result);
    },
    [props.gallery._id, renameEntry],
  );
  const resolveViewerTemporaryHref = useCallback(
    async (item: MediaViewerItem, suppliedPassword?: string) => {
      const url = await resolveViewerSource(item, suppliedPassword);
      if (url === null) {
        throw new Error("The preview is still being prepared");
      }
      return url;
    },
    [resolveViewerSource],
  );

  useEffect(() => {
    if (listing === undefined || thumbnailRequest.current === thumbnailRequestKey) {
      return;
    }
    thumbnailRequest.current = thumbnailRequestKey;
    if (thumbnailEntryIds.length === 0) {
      setThumbnailUrls({});
      return;
    }
    void createThumbnailTickets({
      anonymousClaim: anonymousClaim(),
      galleryId: props.gallery._id,
      folderId: props.rootFolder._id,
      entryIds: thumbnailEntryIds,
    })
      .then((tickets) => {
        if (thumbnailRequest.current !== thumbnailRequestKey) return;
        setThumbnailUrls(
          Object.fromEntries(
            tickets.map(({ entryId, token }) => [
              entryId,
              storageApi(
                `/api/storage/files/${entryId}?ticket=${encodeURIComponent(token)}`,
              ),
            ]),
          ),
        );
      })
      .catch(() => {
        if (thumbnailRequest.current === thumbnailRequestKey) {
          setThumbnailUrls({});
        }
      });
  }, [createThumbnailTickets, thumbnailRequestKey]);

  useEffect(() => {
    if (listing === undefined) return;
    for (const entry of listing.entries) {
      if (
        entry.canDelete &&
        entry.metadataVersion === undefined &&
        isHeifImage(entry.mimeType, entry.name)
      ) {
        void refreshStoredMetadata({
          anonymousClaim: anonymousClaim(),
          galleryId: props.gallery._id,
          entryId: entry._id,
        }).catch(() => undefined);
      }
    }
  }, [listing, props.gallery._id, refreshStoredMetadata]);

  if (listing === undefined) {
    return <PageFrame gallery={props.gallery}><p>Loading…</p></PageFrame>;
  }

  return (
    <PageFrame gallery={props.gallery}>
      {notice !== null && (
        <div className={`${layout.notice} ${layout.noticeBar}`} role="status">
          <span>{notice}</span>
          <button className={layout.iconButton} type="button" onClick={() => setNotice(null)} aria-label="Dismiss message" title="Dismiss">
            <X aria-hidden="true" size={16} />
          </button>
        </div>
      )}
      {listing.access.canUpload ? (
        <UploaderForm
          gallery={props.gallery}
          folderId={props.rootFolder._id}
          onUploaded={(entryId) => setViewerEntry(entryId, false)}
        />
      ) : (
        <p className={layout.notice}>Log in with an allowed account to upload.</p>
      )}

      <div className={styles.entryList}>
        {listing.entries.map((entry) => (
          <UploaderEntry
            key={entry._id}
            entry={entry}
            routeRoot={props.routeRoot}
            thumbnailUrl={thumbnailUrls[entry._id]}
            onOpen={() => setViewerEntry(entry._id, false)}
            onMetadata={() => setMetadataEntryId(entry._id)}
            onDelete={() => setDeleteEntryId(entry._id)}
          />
        ))}
      </div>
      {metadataEntry !== undefined &&
      (metadataEntry.metadataJson !== undefined ||
        metadataEntry.expiresAt !== undefined ||
        metadataEntry.uploader !== undefined) ? (
        <MetadataDialog
          entryName={metadataEntry.name}
          metadataJson={metadataEntry.metadataJson}
          uploader={metadataEntry.uploader}
          expiresAt={metadataEntry.expiresAt}
          canRemoveLocation={
            metadataEntry.canDelete && metadataEntry.mediaKind === "image"
          }
          onClose={() => setMetadataEntryId(null)}
          onRemoveLocation={() =>
            removeStoredLocationData({
              anonymousClaim: anonymousClaim(),
              galleryId: props.gallery._id,
              entryId: metadataEntry._id,
            }).then(() => undefined)
          }
        />
      ) : null}
      {viewerIndex >= 0 ? (
        <MediaViewer
          items={viewerItems}
          initialIndex={viewerIndex}
          themeMode={props.gallery.theme.mode ?? "light"}
          overzoom={profile?.overzoom === true}
          onActiveItemChange={(item) => setViewerEntry(item.id, true)}
          onCopyLink={copyViewerLink}
          onMarkdownModeChange={changeViewerMarkdownMode}
          onTitleChange={changeViewerTitle}
          onDelete={(item) => setDeleteEntryId(item.id)}
          shortcutsSuspended={deleteItem !== undefined}
          resolveSource={resolveViewerSource}
          resolveDownload={resolveViewerDownload}
          resolveTemporaryHref={resolveViewerTemporaryHref}
          onClose={() => setViewerEntry(null, true)}
        />
      ) : null}
      {deleteItem && (
        <DeleteFileDialog
          item={deleteItem}
          onClose={() => setDeleteEntryId(null)}
        />
      )}
    </PageFrame>
  );
}

function UploaderEntry(props: {
  entry: Doc<"entries"> & {
    passwordProtected: boolean;
    canDelete: boolean;
    views: number;
    uploader: string;
  };
  routeRoot: string;
  thumbnailUrl?: string;
  onOpen: () => void;
  onMetadata: () => void;
  onDelete: () => void;
}) {
  const hasLocation = useMemo(
    () =>
      props.entry.metadataJson !== undefined &&
      metadataLocation(parseMetadataJson(props.entry.metadataJson) ?? {}) !== null,
    [props.entry.metadataJson],
  );
  const itemUrl = uploaderItemUrl(props.routeRoot, props.entry._id);
  const openLightbox = (event: ReactMouseEvent<HTMLAnchorElement>) => {
    if (!shouldOpenMediaViewer(event)) return;
    event.preventDefault();
    props.onOpen();
  };
  return (
    <article className={styles.entry}>
      <a
        className={styles.previewLink}
        href={itemUrl}
        aria-label={`View ${props.entry.name}`}
        onClick={openLightbox}
      >
        <span className={styles.thumbnail}>
          {props.entry.mediaKind === "image" ||
          props.entry.mediaKind === "video" ? (
            <MediaThumbnail
              className={styles.mediaThumbnail}
              src={props.thumbnailUrl}
              state={props.entry.thumbnailState}
            />
          ) : (
            <FileGlyph
              extension={props.entry.extension}
              galleryId={props.entry.galleryId}
            />
          )}
        </span>
        <span className={styles.viewAction}>View</span>
      </a>
      <div className={styles.entryFooter}>
        <div className={styles.entryTitle}>
          <a href={itemUrl} title={props.entry.name} onClick={openLightbox}>
            {props.entry.name}
          </a>
          {props.entry.description ? <p>{props.entry.description}</p> : null}
        </div>
        <div className={styles.entryMetadata}>
          <span>{formatBytes(props.entry.size)}</span>
          <span className={styles.metadataLine}>
            <span
              title={`${props.entry.views} ${props.entry.views === 1 ? "view" : "views"}`}
              aria-label={`${props.entry.views} ${props.entry.views === 1 ? "view" : "views"}`}
            >
              {props.entry.views}
              <Eye aria-hidden="true" size={13} />
            </span>
            {props.entry.passwordProtected ? (
              <span title="Password protected" aria-label="Password protected">
                <LockKeyhole aria-hidden="true" size={13} />
              </span>
            ) : null}
            {props.entry.metadataJson !== undefined ||
            props.entry.expiresAt !== undefined ||
            props.entry.uploader !== undefined ? (
              <button
                className={styles.metadataButton}
                type="button"
                onClick={props.onMetadata}
                title="View metadata"
                aria-label={`View metadata for ${props.entry.name}`}
              >
                <Info aria-hidden="true" size={14} />
              </button>
            ) : null}
            {props.entry.unlisted ? (
              <span
                title="Unlisted — visible only to you in the listing"
                aria-label="Unlisted — visible only to you in the listing"
              >
                <EyeOff aria-hidden="true" size={14} />
              </span>
            ) : null}
            {props.entry.expiresAt !== undefined ? (
              <ExpiryIndicator expiresAt={props.entry.expiresAt} />
            ) : null}
            {hasLocation ? (
              <span
                title="Contains GPS location metadata"
                aria-label="Contains GPS location metadata"
                tabIndex={0}
              >
                <MapPin aria-hidden="true" size={14} />
              </span>
            ) : null}
            {props.entry.canDelete ? (
              <button
                className={`${styles.metadataButton} ${styles.deleteButton}`}
                type="button"
                onClick={props.onDelete}
                title="Delete file"
                aria-label={`Delete ${props.entry.name}`}
              >
                <TrashIcon />
              </button>
            ) : null}
          </span>
        </div>
      </div>
    </article>
  );
}

function DeleteFileDialog(props: {
  item: MediaViewerItem;
  onClose: () => void;
}) {
  const removeEntry = useMutation(api.entries.remove);
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  return (
    <Dialog title="Delete file?" onClose={() => {
      if (!deleting) props.onClose();
    }}>
      <form
        className={layout.form}
        onSubmit={(event) => {
          event.preventDefault();
          if (deleting) return;
          setDeleting(true);
          setError(null);
          // The live listing and viewer lookup drop the item on success.
          void removeEntry({
            anonymousClaim: anonymousClaim(),
            entryId: props.item.id as Id<"entries">,
          }).catch((reason: unknown) => {
            setError(friendlyError(reason, "Could not delete the file"));
            setDeleting(false);
          });
        }}
      >
        <p className={styles.deletePrompt}>
          Delete <strong>{props.item.title}</strong>? This cannot be undone.
        </p>
        {error && <p className={layout.formError}>{error}</p>}
        <div className={layout.buttonRow}>
          <button type="button" onClick={props.onClose} disabled={deleting} autoFocus>
            Cancel
          </button>
          <button
            className={styles.confirmDeleteButton}
            type="submit"
            disabled={deleting}
          >
            {deleting ? "Deleting…" : "Delete"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function MetadataDialog(props: {
  entryName: string;
  metadataJson?: string;
  uploader?: string;
  expiresAt?: number;
  canRemoveLocation: boolean;
  onClose: () => void;
  onRemoveLocation: () => Promise<void>;
}) {
  const [confirmRemoval, setConfirmRemoval] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [removeRequested, setRemoveRequested] = useState(false);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const metadata =
    props.metadataJson === undefined
      ? null
      : parseMetadataJson(props.metadataJson);
  const rows = metadataRows(metadata ?? {}, props.uploader);
  const location = metadata === null ? null : metadataLocation(metadata);
  const mapUrls =
    location === null ? null : openStreetMapUrls(location);

  if (confirmRemoval) {
    return (
      <Dialog
        title="Remove location data?"
        onClose={() => {
          if (!removing) setConfirmRemoval(false);
        }}
      >
        <div className={layout.form}>
          <p className={styles.deletePrompt}>
            Permanently remove location data from{" "}
            <strong>{props.entryName}</strong>? The image file will be rewritten
            and this cannot be undone.
          </p>
          {removeError ? (
            <p className={layout.formError}>{removeError}</p>
          ) : null}
          <div className={layout.buttonRow}>
            <button
              type="button"
              onClick={() => setConfirmRemoval(false)}
              disabled={removing}
            >
              Cancel
            </button>
            <button
              className={styles.confirmDeleteButton}
              type="button"
              disabled={removing}
              onClick={() => {
                setRemoving(true);
                setRemoveError(null);
                void props
                  .onRemoveLocation()
                  .then(() => {
                    setRemoveRequested(true);
                    setConfirmRemoval(false);
                  })
                  .catch((reason: unknown) => {
                    setRemoveError(
                      friendlyError(reason, "Could not remove location data"),
                    );
                  })
                  .finally(() => setRemoving(false));
              }}
            >
              {removing ? "Removing…" : "Remove"}
            </button>
          </div>
        </div>
      </Dialog>
    );
  }

  return (
    <Dialog title="Metadata" onClose={props.onClose}>
      {rows.length > 0 || props.expiresAt !== undefined ? (
        <div className={styles.metadataContent}>
          {removeRequested ? (
            <p className={layout.notice}>
              {location === null
                ? "Location data removed."
                : "Removing location data…"}
            </p>
          ) : null}
          <div className={styles.metadataTableFrame}>
            <table className={styles.metadataTable}>
              <tbody>
                {props.expiresAt !== undefined ? (
                  <tr>
                    <th scope="row">Expires</th>
                    <td>
                      <ExpiryIndicator expiresAt={props.expiresAt} showDate />
                    </td>
                  </tr>
                ) : null}
                {rows.map((row) => (
                  <tr key={row.key}>
                    <th scope="row">{row.label}</th>
                    <td>
                      <span className={styles.metadataValue}>
                        <span>{row.value}</span>
                        {row.key === "GPSLatitude" &&
                        location !== null &&
                        props.canRemoveLocation ? (
                          <button
                            className={styles.locationDeleteButton}
                            type="button"
                            onClick={() => setConfirmRemoval(true)}
                            title="Remove location data"
                            aria-label={`Remove location data from ${props.entryName}`}
                          >
                            <TrashIcon />
                          </button>
                        ) : null}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {mapUrls ? (
            <figure className={styles.metadataMap}>
              <iframe
                src={mapUrls.embed}
                title="Media location on OpenStreetMap"
                loading="lazy"
                referrerPolicy="no-referrer"
              />
              <figcaption>
                <a
                  href={mapUrls.full}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  View larger map
                </a>
              </figcaption>
            </figure>
          ) : null}
        </div>
      ) : (
        <p className={styles.metadataUnavailable}>Metadata is unavailable.</p>
      )}
    </Dialog>
  );
}
