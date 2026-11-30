import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Clock,
  Download,
  FolderOpen,
  GripVertical,
  Play,
  Plus,
  Search,
  Star,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  formatPatchRemainingRetention,
  RETENTION_POLICY_OPTIONS,
} from '../audio/pianoPersistence';
import {
  MixerChannel,
  PatchRetentionPolicy,
  SoundPatch,
} from '../types/audio';

type LibraryFilterTab =
  | 'all'
  | 'favorites'
  | 'grand'
  | 'upright'
  | 'ep-digital'
  | 'npno'
  | 'sf2';

const INTERNAL_PATCH_DND_MIME = 'application/x-gugaikeys-patch-id';

interface DropTargetState {
  patchId: string;
  placement: 'before' | 'after';
}

interface PatchPickerModalProps {
  isOpen: boolean;
  channelIndex: number;
  currentPatchId: string;
  channels: MixerChannel[];
  patches: SoundPatch[];
  defaultRetentionPolicy: PatchRetentionPolicy;
  isImporting: boolean;
  importError: string | null;
  onSelectPatch: (patch: SoundPatch) => void;
  onAuditionPatch: (patch: SoundPatch) => void;
  onImportFiles: (files: FileList) => Promise<void>;
  onReorderPatches: (
    sourcePatchId: string,
    targetPatchId: string,
    placement: 'before' | 'after'
  ) => void;
  onTogglePatchFavorite: (patchId: string) => void;
  onChangeDefaultRetention: (policy: PatchRetentionPolicy) => void;
  onChangePatchesRetention: (patchIds: string[], policy: PatchRetentionPolicy) => void;
  onClearChannelPatch: () => void;
  onRemovePatches: (patchIds: string[]) => void;
  onClearAllPatches: () => void;
  onClose: () => void;
}

function resolvePatchTypeLabel(patch: SoundPatch): string {
  if (patch.npnoMeta) {
    return `${patch.npnoMeta.nordPartition} · ${patch.npnoMeta.sizeClass}`;
  }
  if (patch.profile === 'velvet-upright') return 'Upright';
  if (patch.category === 'Piano Acústico') return 'Grand';
  if (patch.profile === 'fm-crystal-ep') return 'Digital';
  if (patch.category === 'Piano Elétrico') return 'Electric';
  return `.${patch.format.toUpperCase()}`;
}

function matchesLibraryFilter(
  patch: SoundPatch,
  filter: LibraryFilterTab,
  query: string
): boolean {
  if (query.trim().length > 0) {
    const q = query.trim().toLowerCase();
    const hit =
      patch.name.toLowerCase().includes(q) ||
      patch.fileName.toLowerCase().includes(q) ||
      patch.category.toLowerCase().includes(q);
    if (!hit) return false;
  }

  if (filter === 'all') return true;
  if (filter === 'favorites') return Boolean(patch.isFavorite);
  if (filter === 'npno') return patch.format === 'npno';
  if (filter === 'sf2') return patch.format === 'sf2';

  const partition = patch.npnoMeta?.nordPartition;
  if (filter === 'grand') {
    return partition ? partition === 'Grand' : patch.category === 'Piano Acústico' && patch.profile !== 'velvet-upright';
  }
  if (filter === 'upright') {
    return partition ? partition === 'Upright' : patch.profile === 'velvet-upright';
  }
  if (filter === 'ep-digital') {
    return partition
      ? partition === 'Electric' || partition === 'Digital' || partition === 'Clav/Harpsi'
      : patch.category === 'Piano Elétrico';
  }
  return true;
}

export const PatchPickerModal: React.FC<PatchPickerModalProps> = ({
  isOpen,
  channelIndex,
  currentPatchId,
  channels,
  patches,
  defaultRetentionPolicy,
  isImporting,
  importError,
  onSelectPatch,
  onAuditionPatch,
  onImportFiles,
  onReorderPatches,
  onTogglePatchFavorite,
  onChangeDefaultRetention,
  onChangePatchesRetention,
  onClearChannelPatch,
  onRemovePatches,
  onClearAllPatches,
  onClose,
}) => {
  const [filter, setFilter] = useState<LibraryFilterTab>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [nowTickMs, setNowTickMs] = useState(() => Date.now());
  const [isDraggingOverFile, setIsDraggingOverFile] = useState(false);
  const [draggingPatchId, setDraggingPatchId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<DropTargetState | null>(null);

  const dragDepthRef = useRef(0);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pointerDragRef = useRef<{
    pointerId: number;
    sourcePatchId: string;
    moved: boolean;
  } | null>(null);
  const suppressClickUntilRef = useRef<number>(0);

  // Refresh live countdown labels every 30s while Piano Library is open
  useEffect(() => {
    if (!isOpen) return;
    setNowTickMs(Date.now());
    const id = window.setInterval(() => {
      setNowTickMs(Date.now());
    }, 30_000);
    return () => window.clearInterval(id);
  }, [isOpen]);

  // Keep selectedIds pruned to existing patches
  useEffect(() => {
    setSelectedIds((prev) => {
      if (prev.size === 0) return prev;
      const valid = new Set(patches.map((p) => p.id));
      let changed = false;
      const next = new Set<string>();
      prev.forEach((id) => {
        if (valid.has(id)) {
          next.add(id);
        } else {
          changed = true;
        }
      });
      return changed ? next : prev;
    });
  }, [patches]);

  const favoriteCount = useMemo(
    () => patches.filter((p) => Boolean(p.isFavorite)).length,
    [patches]
  );

  const totalLibraryMb = useMemo(
    () => patches.reduce((acc, p) => acc + (Number.isFinite(p.sizeMb) ? p.sizeMb : 0), 0),
    [patches]
  );

  const visiblePatches = useMemo(
    () => patches.filter((p) => matchesLibraryFilter(p, filter, searchQuery)),
    [patches, filter, searchQuery]
  );

  const globalOrderMap = useMemo(() => {
    const map = new Map<string, number>();
    patches.forEach((p, idx) => map.set(p.id, idx + 1));
    return map;
  }, [patches]);

  const usedSlotsByPatchId = useMemo(() => {
    const map = new Map<string, number[]>();
    channels.forEach((ch, idx) => {
      if (!ch.patchId) return;
      const arr = map.get(ch.patchId) || [];
      arr.push(idx + 1);
      map.set(ch.patchId, arr);
    });
    return map;
  }, [channels]);

  const hasCurrentPatch = useMemo(
    () => Boolean(currentPatchId && patches.some((p) => p.id === currentPatchId)),
    [currentPatchId, patches]
  );

  const allVisibleSelected = useMemo(
    () =>
      visiblePatches.length > 0 &&
      visiblePatches.every((p) => selectedIds.has(p.id)),
    [visiblePatches, selectedIds]
  );

  if (!isOpen) return null;

  const toggleSelectPatch = (patchId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(patchId)) {
        next.delete(patchId);
      } else {
        next.add(patchId);
      }
      return next;
    });
  };

  const toggleSelectAllVisible = () => {
    if (allVisibleSelected) {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        visiblePatches.forEach((p) => next.delete(p.id));
        return next;
      });
    } else {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        visiblePatches.forEach((p) => next.add(p.id));
        return next;
      });
    }
  };

  const isExternalFileDrag = (e: React.DragEvent<HTMLElement>): boolean => {
    const types = e.dataTransfer?.types;
    if (!types) return false;
    return types.includes('Files') && !types.includes(INTERNAL_PATCH_DND_MIME);
  };

  const handleModalDragEnter = (e: React.DragEvent<HTMLDivElement>) => {
    if (!isExternalFileDrag(e)) return;
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current += 1;
    setIsDraggingOverFile(true);
  };

  const handleModalDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    if (!isExternalFileDrag(e)) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'copy';
  };

  const handleModalDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    if (!isExternalFileDrag(e)) return;
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDraggingOverFile(false);
    }
  };

  const handleModalDrop = (e: React.DragEvent<HTMLDivElement>) => {
    if (!isExternalFileDrag(e)) return;
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = 0;
    setIsDraggingOverFile(false);
    if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
      void onImportFiles(e.dataTransfer.files);
    }
  };

  const computeRowPlacement = (
    rowEl: HTMLElement,
    clientY: number
  ): 'before' | 'after' => {
    const rect = rowEl.getBoundingClientRect();
    return clientY < rect.top + rect.height * 0.5 ? 'before' : 'after';
  };

  // HTML5 Drag-and-Drop Reorder Handlers
  const handleRowDragStart = (patchId: string, e: React.DragEvent<HTMLDivElement>) => {
    if (visiblePatches.length < 2) {
      e.preventDefault();
      return;
    }
    e.stopPropagation();
    e.dataTransfer.effectAllowed = 'move';
    try {
      e.dataTransfer.setData(INTERNAL_PATCH_DND_MIME, patchId);
      e.dataTransfer.setData('text/plain', patchId);
    } catch {
      // Safe fallback
    }
    setDraggingPatchId(patchId);
    setDropTarget(null);
  };

  const handleRowDragOver = (targetPatchId: string, e: React.DragEvent<HTMLDivElement>) => {
    if (isExternalFileDrag(e)) return;
    const activeSourceId =
      draggingPatchId || e.dataTransfer.getData(INTERNAL_PATCH_DND_MIME);
    if (!activeSourceId || activeSourceId === targetPatchId) {
      if (dropTarget !== null) setDropTarget(null);
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'move';
    const placement = computeRowPlacement(e.currentTarget, e.clientY);
    if (
      !dropTarget ||
      dropTarget.patchId !== targetPatchId ||
      dropTarget.placement !== placement
    ) {
      setDropTarget({ patchId: targetPatchId, placement });
    }
  };

  const handleRowDrop = (targetPatchId: string, e: React.DragEvent<HTMLDivElement>) => {
    if (isExternalFileDrag(e)) return;
    e.preventDefault();
    e.stopPropagation();
    const sourceId =
      draggingPatchId ||
      e.dataTransfer.getData(INTERNAL_PATCH_DND_MIME) ||
      e.dataTransfer.getData('text/plain');
    const placement = computeRowPlacement(e.currentTarget, e.clientY);
    setDraggingPatchId(null);
    setDropTarget(null);
    suppressClickUntilRef.current = performance.now() + 200;

    if (sourceId && sourceId !== targetPatchId) {
      onReorderPatches(sourceId, targetPatchId, placement);
    }
  };

  const handleRowDragEnd = () => {
    setDraggingPatchId(null);
    setDropTarget(null);
    suppressClickUntilRef.current = performance.now() + 180;
  };

  // Touch / Stylus / Mouse Grip-Handle Pointer Reorder
  const handleGripPointerDown = (
    patchId: string,
    e: React.PointerEvent<HTMLButtonElement>
  ) => {
    if (visiblePatches.length < 2) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Safe fallback
    }
    pointerDragRef.current = {
      pointerId: e.pointerId,
      sourcePatchId: patchId,
      moved: false,
    };
    setDraggingPatchId(patchId);
    setDropTarget(null);
  };

  const handleGripPointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const drag = pointerDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    e.preventDefault();
    e.stopPropagation();
    drag.moved = true;

    const hit = document.elementFromPoint(e.clientX, e.clientY);
    const rowEl = hit?.closest<HTMLElement>('[data-patch-row-id]');
    if (!rowEl) return;

    const targetId = rowEl.dataset.patchRowId;
    if (!targetId || targetId === drag.sourcePatchId) {
      if (dropTarget !== null) setDropTarget(null);
      return;
    }

    const placement = computeRowPlacement(rowEl, e.clientY);
    if (
      !dropTarget ||
      dropTarget.patchId !== targetId ||
      dropTarget.placement !== placement
    ) {
      setDropTarget({ patchId: targetId, placement });
    }
  };

  const finishGripPointerDrag = (e: React.PointerEvent<HTMLButtonElement>) => {
    const drag = pointerDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    e.preventDefault();
    e.stopPropagation();
    pointerDragRef.current = null;

    if (drag.moved && dropTarget && dropTarget.patchId !== drag.sourcePatchId) {
      onReorderPatches(drag.sourcePatchId, dropTarget.patchId, dropTarget.placement);
    }

    setDraggingPatchId(null);
    setDropTarget(null);
    suppressClickUntilRef.current = performance.now() + 220;
  };

  const handleRowKeyReorder = (
    patchId: string,
    visibleIdx: number,
    e: React.KeyboardEvent<HTMLDivElement>
  ) => {
    if (!e.altKey) return;
    if (e.key === 'ArrowUp' && visibleIdx > 0) {
      e.preventDefault();
      onReorderPatches(patchId, visiblePatches[visibleIdx - 1].id, 'before');
    } else if (e.key === 'ArrowDown' && visibleIdx < visiblePatches.length - 1) {
      e.preventDefault();
      onReorderPatches(patchId, visiblePatches[visibleIdx + 1].id, 'after');
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="patch-picker-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-2 sm:p-4 safe-x safe-b"
      onClick={onClose}
    >
      <div
        onDragEnter={handleModalDragEnter}
        onDragOver={handleModalDragOver}
        onDragLeave={handleModalDragLeave}
        onDrop={handleModalDrop}
        className={`relative w-full max-w-3xl max-h-[92dvh] flex flex-col bg-[#121419] border rounded-[6px] overflow-hidden shadow-2xl transition-colors ${
          isDraggingOverFile
            ? 'border-[#D42230] ring-2 ring-[#D42230]/50'
            : 'border-[#2E323D]'
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Clean Studio Header: Piano Library */}
        <div className="shrink-0 flex items-center justify-between gap-3 px-4 sm:px-5 py-3 bg-gradient-to-b from-[#B31D28] to-[#8C131C] border-b border-[#5E0A10] text-white">
          <div className="min-w-0 flex items-baseline gap-2.5">
            <h2
              id="patch-picker-title"
              className="font-display text-base sm:text-lg font-extrabold tracking-tight text-white truncate"
            >
              Piano Library
            </h2>
            <span className="font-mono text-xs text-red-100/85 tabular-nums shrink-0">
              Piano {channelIndex + 1}
            </span>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar Piano Library"
            className="p-1.5 text-white/85 hover:text-white hover:bg-black/20 rounded-[4px] transition-colors shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Category Tabs + Add Piano Action */}
        <div className="shrink-0 flex flex-col lg:flex-row lg:items-center justify-between gap-2 px-3.5 sm:px-5 py-2.5 bg-[#0C0E12] border-b border-[#232732]">
          <div className="flex items-center gap-1 overflow-x-auto p-0.5 bg-[#161920] border border-[#262A35] rounded-[4px]">
            {(
              [
                { id: 'all', label: 'Todos' },
                {
                  id: 'favorites',
                  label: favoriteCount > 0 ? `Favoritos (${favoriteCount})` : 'Favoritos',
                },
                { id: 'grand', label: 'Grand' },
                { id: 'upright', label: 'Upright' },
                { id: 'ep-digital', label: 'EP / Digital' },
                { id: 'npno', label: '.NPNO' },
                { id: 'sf2', label: '.SF2' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={`px-2.5 py-1 text-xs font-medium rounded-[3px] transition-colors whitespace-nowrap shrink-0 ${
                  filter === tab.id
                    ? 'bg-[#A61B26] text-white font-semibold'
                    : 'text-zinc-400 hover:text-zinc-100'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="w-full lg:w-auto flex items-center gap-1.5 shrink-0">
            {/* No accept attribute so .npno files are never blocked on any OS */}
            <input
              ref={fileInputRef}
              type="file"
              multiple
              className="hidden"
              onChange={(e) => {
                if (e.target.files && e.target.files.length > 0) {
                  void onImportFiles(e.target.files);
                  e.target.value = '';
                }
              }}
            />
            <button
              type="button"
              disabled={isImporting}
              onClick={() => fileInputRef.current?.click()}
              className="w-full lg:w-auto inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold bg-[#A61B26] hover:bg-[#BC202C] border border-[#D42A37] text-white rounded-[4px] transition-colors whitespace-nowrap"
            >
              {isImporting ? (
                <Upload className="w-3.5 h-3.5" />
              ) : (
                <Plus className="w-3.5 h-3.5 text-white" />
              )}
              {isImporting ? 'Incluindo...' : 'Incluir Piano'}
            </button>
          </div>
        </div>

        {/* Efficient Library Management Bar: Search + Default Retention Time + Summary */}
        <div className="shrink-0 px-3.5 sm:px-5 py-2 bg-[#101319] border-b border-[#20242E] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            {patches.length > 0 && (
              <div className="relative flex-1 sm:flex-initial sm:w-48">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-zinc-500" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Buscar piano..."
                  aria-label="Buscar piano na biblioteca"
                  className="w-full h-7 pl-8 pr-2 bg-[#0B0D11] border border-[#272B36] focus:border-[#A61B26] rounded-[3px] text-xs text-zinc-100 placeholder:text-zinc-500 outline-none transition-colors"
                />
              </div>
            )}

            <div className="relative inline-flex items-center">
              <Clock className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-zinc-400" />
              <select
                value={defaultRetentionPolicy}
                onChange={(e) =>
                  onChangeDefaultRetention(e.target.value as PatchRetentionPolicy)
                }
                title="Tempo de permanência padrão"
                aria-label="Tempo de permanência padrão"
                className="h-7 pl-7 pr-2.5 bg-[#0B0D11] border border-[#272B36] hover:border-[#3A4050] focus:border-[#A61B26] rounded-[3px] text-xs font-medium text-zinc-100 outline-none transition-colors cursor-pointer"
              >
                {RETENTION_POLICY_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id} className="bg-[#121419] text-zinc-100">
                    {opt.shortLabel}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {patches.length > 0 && (
            <div className="text-xs font-mono tabular-nums text-zinc-400 shrink-0">
              <span>
                {patches.length} {patches.length === 1 ? 'piano' : 'pianos'}
              </span>
              <span aria-hidden="true"> · </span>
              <span>{totalLibraryMb.toFixed(1)} MB</span>
            </div>
          )}
        </div>

        {importError && (
          <div className="shrink-0 px-4 sm:px-5 py-2 bg-red-950/70 border-b border-red-800/70 text-xs text-red-200">
            {importError}
          </div>
        )}

        {/* Column Header + Multi-Select Control */}
        {visiblePatches.length > 0 && (
          <div className="hidden sm:grid sm:grid-cols-[minmax(0,2.3fr)_minmax(0,1.25fr)_auto] items-center gap-3 px-4 sm:px-5 py-1.5 bg-[#0D1015] border-b border-[#222631] text-[11px] font-medium text-zinc-400 select-none">
            <label className="inline-flex items-center gap-2 cursor-pointer min-w-0">
              <input
                type="checkbox"
                checked={allVisibleSelected}
                onChange={toggleSelectAllVisible}
                aria-label="Selecionar todos os pianos visíveis"
                className="w-3.5 h-3.5 rounded-[2px] accent-[#A61B26] cursor-pointer shrink-0"
              />
              <span>Piano</span>
            </label>
            <span>Tempo Salvo</span>
            <span className="text-right pr-1">Ações</span>
          </div>
        )}

        {/* Scrollable Piano List */}
        <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-[#1E222B]">
          {visiblePatches.length === 0 ? (
            <div className="p-4 sm:p-6">
              {patches.length === 0 ? (
                <div
                  onClick={() => {
                    if (!isImporting) fileInputRef.current?.click();
                  }}
                  className={`px-4 py-8 rounded-[4px] border border-dashed flex flex-col items-center justify-center text-center gap-3 cursor-pointer transition-colors ${
                    isDraggingOverFile
                      ? 'border-[#D42230] bg-[#251317]'
                      : 'border-[#323644] bg-[#0F1217] hover:border-[#52586E] hover:bg-[#141820]'
                  }`}
                >
                  <div className="w-10 h-10 rounded-[4px] bg-[#191D26] border border-[#2D3240] flex items-center justify-center text-zinc-200">
                    {isDraggingOverFile ? (
                      <Upload className="w-5 h-5 text-red-400" />
                    ) : (
                      <FolderOpen className="w-5 h-5 text-red-400" />
                    )}
                  </div>
                  <div className="space-y-1 max-w-md">
                    <p className="font-display text-sm font-bold text-zinc-100">
                      {isDraggingOverFile
                        ? 'Solte para incluir na Piano Library'
                        : 'Nenhum piano incluído'}
                    </p>
                    <p className="text-xs text-zinc-400 leading-relaxed">
                      Inclua ou arraste seus arquivos{' '}
                      <span className="font-mono text-zinc-200">.NPNO</span>,{' '}
                      <span className="font-mono text-zinc-200">.NSMP</span>,{' '}
                      <span className="font-mono text-zinc-200">.SF2</span>,{' '}
                      <span className="font-mono text-zinc-200">.SFZ</span>,{' '}
                      <span className="font-mono text-zinc-200">.WAV</span>,{' '}
                      <span className="font-mono text-zinc-200">.FLAC</span> ou{' '}
                      <span className="font-mono text-zinc-200">.ZIP</span>.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={isImporting}
                    onClick={(e) => {
                      e.stopPropagation();
                      fileInputRef.current?.click();
                    }}
                    className="mt-0.5 inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold bg-[#A61B26] hover:bg-[#BC202C] border border-[#D42A37] text-white rounded-[4px] transition-colors"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    {isImporting ? 'Incluindo...' : 'Incluir Piano'}
                  </button>
                </div>
              ) : (
                <div className="py-6 flex flex-col items-center justify-center text-center gap-2">
                  <p className="text-xs text-zinc-400">
                    Nenhum piano encontrado para o filtro atual.
                  </p>
                </div>
              )}
            </div>
          ) : (
            visiblePatches.map((patch, visibleIdx) => {
              const isSelectedSlot = patch.id === currentPatchId;
              const isChecked = selectedIds.has(patch.id);
              const isFavorite = Boolean(patch.isFavorite);
              const isBeingDragged = draggingPatchId === patch.id;
              const isDropBefore =
                dropTarget?.patchId === patch.id && dropTarget.placement === 'before';
              const isDropAfter =
                dropTarget?.patchId === patch.id && dropTarget.placement === 'after';
              const orderNum = String(globalOrderMap.get(patch.id) ?? visibleIdx + 1).padStart(
                2,
                '0'
              );
              const canDrag = visiblePatches.length >= 2 && searchQuery.trim().length === 0;
              const typeLabel = resolvePatchTypeLabel(patch);
              const usedSlots = usedSlotsByPatchId.get(patch.id) || [];
              const effectivePolicy: PatchRetentionPolicy =
                patch.retentionPolicy ??
                (patch.isPermanent === false ? 'session' : 'permanent');
              const remainingText = formatPatchRemainingRetention(patch, nowTickMs);
              const hasCountdown =
                effectivePolicy !== 'permanent' && effectivePolicy !== 'session';

              return (
                <div
                  key={patch.id}
                  data-patch-row-id={patch.id}
                  tabIndex={0}
                  draggable={canDrag}
                  onKeyDown={(e) => handleRowKeyReorder(patch.id, visibleIdx, e)}
                  onDragStart={(e) => handleRowDragStart(patch.id, e)}
                  onDragOver={(e) => handleRowDragOver(patch.id, e)}
                  onDrop={(e) => handleRowDrop(patch.id, e)}
                  onDragEnd={handleRowDragEnd}
                  onClick={() => {
                    if (performance.now() < suppressClickUntilRef.current) return;
                    onSelectPatch(patch);
                    onClose();
                  }}
                  className={`relative flex flex-col sm:grid sm:grid-cols-[minmax(0,2.3fr)_minmax(0,1.25fr)_auto] sm:items-center gap-2 sm:gap-3 px-3 sm:px-5 py-2.5 cursor-pointer transition-all outline-none focus-visible:bg-[#1B1F29] ${
                    isBeingDragged
                      ? 'opacity-50 bg-[#1F171A]'
                      : isSelectedSlot
                      ? 'bg-[#221519]'
                      : isChecked
                      ? 'bg-[#171C26]'
                      : 'hover:bg-[#181B22]'
                  } ${
                    isDropBefore
                      ? 'shadow-[inset_0_2px_0_#EF4444] bg-[#24161A]'
                      : isDropAfter
                      ? 'shadow-[inset_0_-2px_0_#EF4444] bg-[#24161A]'
                      : ''
                  }`}
                >
                  {/* Column 1: Checkbox + Drag Handle + Name & Clean Metadata */}
                  <div className="flex items-center gap-2 min-w-0">
                    <input
                      type="checkbox"
                      checked={isChecked}
                      onChange={() => toggleSelectPatch(patch.id)}
                      onClick={(e) => e.stopPropagation()}
                      aria-label={`Selecionar ${patch.name}`}
                      className="w-3.5 h-3.5 rounded-[2px] accent-[#A61B26] cursor-pointer shrink-0"
                    />

                    <button
                      type="button"
                      tabIndex={-1}
                      aria-label={`Reordenar ${patch.name}`}
                      onClick={(e) => e.stopPropagation()}
                      onPointerDown={(e) => handleGripPointerDown(patch.id, e)}
                      onPointerMove={handleGripPointerMove}
                      onPointerUp={finishGripPointerDrag}
                      onPointerCancel={finishGripPointerDrag}
                      className={`p-1 -ml-1 rounded-[3px] text-zinc-500 transition-colors touch-none shrink-0 ${
                        canDrag
                          ? 'cursor-grab active:cursor-grabbing hover:text-zinc-200 hover:bg-white/[0.06]'
                          : 'opacity-30 cursor-default'
                      }`}
                    >
                      <GripVertical className="w-4 h-4" />
                    </button>

                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="font-mono text-[11px] text-zinc-500 tabular-nums shrink-0">
                          {orderNum}.
                        </span>
                        <span className="font-display text-sm font-semibold text-zinc-100 truncate">
                          {patch.name}
                        </span>
                        {isSelectedSlot && (
                          <Check className="w-3.5 h-3.5 text-red-400 shrink-0" />
                        )}
                      </div>
                      <div className="text-[11px] font-mono tabular-nums text-zinc-400 truncate mt-0.5">
                        <span>{typeLabel}</span>
                        <span aria-hidden="true"> · </span>
                        <span>{patch.sizeMb.toFixed(1)} MB</span>
                        {usedSlots.length > 0 && (
                          <>
                            <span aria-hidden="true"> · </span>
                            <span className="text-[#BFE7FF]">
                              Piano {usedSlots.join(', ')}
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Column 2: Per-Piano User-Controlled Retention Selector */}
                  <div
                    className="flex items-center gap-2 pl-7 sm:pl-0"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <select
                      value={effectivePolicy}
                      onChange={(e) =>
                        onChangePatchesRetention(
                          [patch.id],
                          e.target.value as PatchRetentionPolicy
                        )
                      }
                      aria-label={`Tempo salvo para ${patch.name}`}
                      className="h-7 px-2 bg-[#0C0E13] border border-[#272B36] hover:border-[#3A4050] focus:border-[#A61B26] rounded-[3px] text-xs text-zinc-200 outline-none transition-colors cursor-pointer"
                    >
                      {RETENTION_POLICY_OPTIONS.map((opt) => (
                        <option
                          key={opt.id}
                          value={opt.id}
                          className="bg-[#121419] text-zinc-100"
                        >
                          {opt.shortLabel}
                        </option>
                      ))}
                    </select>

                    {hasCountdown && (
                      <span className="font-mono text-[11px] tabular-nums text-amber-300/90 whitespace-nowrap">
                        {remainingText}
                      </span>
                    )}
                  </div>

                  {/* Column 3: Row Actions (Favorite, Preview, Download, Remove, Load) */}
                  <div
                    className="flex items-center justify-end gap-1 shrink-0 pl-7 sm:pl-0"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      onClick={() => onTogglePatchFavorite(patch.id)}
                      title={isFavorite ? 'Remover dos favoritos' : 'Favoritar'}
                      className={`p-1.5 border rounded-[3px] transition-colors ${
                        isFavorite
                          ? 'bg-[#261E0F] hover:bg-[#332814] border-[#85621E] text-amber-300'
                          : 'bg-[#0E1015] hover:bg-[#20242E] border-[#282C37] text-zinc-400 hover:text-amber-200'
                      }`}
                    >
                      <Star
                        className={`w-3.5 h-3.5 ${isFavorite ? 'fill-amber-300' : ''}`}
                      />
                    </button>

                    <button
                      type="button"
                      onClick={() => onAuditionPatch(patch)}
                      title="Ouvir prévia"
                      className="p-1.5 bg-[#0E1015] hover:bg-[#20242E] border border-[#282C37] rounded-[3px] text-zinc-300 hover:text-white transition-colors"
                    >
                      <Play className="w-3.5 h-3.5" />
                    </button>

                    {patch.rawAssetUrl && (
                      <a
                        href={patch.rawAssetUrl}
                        download={patch.fileName}
                        title="Baixar arquivo original"
                        className="p-1.5 bg-[#0E1015] hover:bg-[#20242E] border border-[#282C37] rounded-[3px] text-zinc-300 hover:text-emerald-300 transition-colors inline-flex items-center justify-center"
                      >
                        <Download className="w-3.5 h-3.5" />
                      </a>
                    )}

                    <button
                      type="button"
                      onClick={() => onRemovePatches([patch.id])}
                      title="Remover piano da biblioteca"
                      className="p-1.5 bg-[#0E1015] hover:bg-red-950/60 border border-[#282C37] hover:border-red-800/60 rounded-[3px] text-zinc-400 hover:text-red-300 transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        onSelectPatch(patch);
                        onClose();
                      }}
                      className={`px-2.5 py-1.5 text-xs font-semibold rounded-[3px] transition-colors whitespace-nowrap ${
                        isSelectedSlot
                          ? 'bg-[#A61B26] text-white'
                          : 'bg-[#222630] hover:bg-[#2E3340] text-zinc-100'
                      }`}
                    >
                      {isSelectedSlot ? 'Ativo' : 'Carregar'}
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Footer Management Bar: Batch Actions & Full User Autonomy */}
        {(patches.length > 0 || hasCurrentPatch) && (
          <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 px-3.5 sm:px-5 py-2.5 bg-[#090B0E] border-t border-[#222631]">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              {selectedIds.size > 0 ? (
                <>
                  <span className="text-xs font-mono tabular-nums text-zinc-200">
                    {selectedIds.size}{' '}
                    {selectedIds.size === 1 ? 'selecionado' : 'selecionados'}
                  </span>
                  <select
                    defaultValue=""
                    onChange={(e) => {
                      const val = e.target.value as PatchRetentionPolicy;
                      if (!val) return;
                      onChangePatchesRetention(Array.from(selectedIds), val);
                      e.target.value = '';
                    }}
                    aria-label="Definir tempo salvo para selecionados"
                    className="h-7 px-2 bg-[#141821] border border-[#2C313F] rounded-[3px] text-xs text-zinc-200 outline-none cursor-pointer"
                  >
                    <option value="" disabled>
                      Alterar tempo...
                    </option>
                    {RETENTION_POLICY_OPTIONS.map((opt) => (
                      <option
                        key={opt.id}
                        value={opt.id}
                        className="bg-[#121419] text-zinc-100"
                      >
                        {opt.label}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => {
                      const ids = Array.from(selectedIds);
                      setSelectedIds(new Set());
                      onRemovePatches(ids);
                    }}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold bg-red-950/60 hover:bg-red-900/70 border border-red-800/60 text-red-200 hover:text-white rounded-[3px] transition-colors whitespace-nowrap"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Remover selecionados
                  </button>
                </>
              ) : (
                hasCurrentPatch && (
                  <button
                    type="button"
                    onClick={() => {
                      onClearChannelPatch();
                      onClose();
                    }}
                    className="px-2.5 py-1 text-xs font-medium bg-[#181B23] hover:bg-[#222631] border border-[#2C313F] text-zinc-300 hover:text-white rounded-[3px] transition-colors whitespace-nowrap"
                  >
                    Esvaziar Piano {channelIndex + 1}
                  </button>
                )
              )}
            </div>

            {patches.length > 0 && (
              <div className="flex items-center gap-2 ml-auto">
                {confirmClearAll ? (
                  <div className="inline-flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmClearAll(false);
                        setSelectedIds(new Set());
                        onClearAllPatches();
                      }}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold bg-red-700 hover:bg-red-600 text-white rounded-[3px] transition-colors whitespace-nowrap"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Confirmar remoção total
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmClearAll(false)}
                      className="px-2 py-1 text-xs font-medium bg-[#181B23] hover:bg-[#222631] border border-[#2C313F] text-zinc-300 rounded-[3px] transition-colors whitespace-nowrap"
                    >
                      Cancelar
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmClearAll(true)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-zinc-400 hover:text-red-200 hover:bg-red-950/40 rounded-[3px] transition-colors whitespace-nowrap"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Remover todos
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
