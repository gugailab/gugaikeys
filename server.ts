import express from 'express';
import type { Request, Response } from 'express';
import { createWriteStream, existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PUBLIC_DIR = path.resolve(__dirname, 'public');
const PUBLIC_BUNDLE_PATH = path.resolve(PUBLIC_DIR, 'permanent-pianos.json');
const PUBLIC_MEDIA_DIR = path.resolve(PUBLIC_DIR, 'permanent-media');

const DIST_DIR = path.resolve(__dirname, 'dist');
const DIST_BUNDLE_PATH = path.resolve(DIST_DIR, 'permanent-pianos.json');
const DIST_MEDIA_DIR = path.resolve(DIST_DIR, 'permanent-media');

interface StoredPianoRecord {
  id: string;
  name: string;
  fileName?: string;
  format?: string;
  profile: string;
  isPermanent?: boolean;
  addedAt?: number;
  retentionPolicy?: string;
  expiresAt?: number | null;
  rawAssetUrl?: string;
  rawByteLength?: number;
  rawPresetIndex?: number;
  bitDepth?: number;
  [key: string]: unknown;
}

interface PermanentBundlePayload {
  patches: StoredPianoRecord[];
  defaultChannels: unknown[] | null;
  updatedAt: number;
}

const EMPTY_BUNDLE: PermanentBundlePayload = {
  patches: [],
  defaultChannels: null,
  updatedAt: 0,
};

function sanitizeAssetFileName(raw: string): string {
  const base = path.basename(raw || 'piano.bin');
  const cleaned = base.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/_{2,}/g, '_');
  return cleaned.length > 0 ? cleaned.slice(0, 180) : `piano_${Date.now()}.bin`;
}

function isValidPatchRecord(item: unknown): item is StoredPianoRecord {
  if (!item || typeof item !== 'object') return false;
  const rec = item as Record<string, unknown>;
  return (
    typeof rec.id === 'string' &&
    rec.id.length > 0 &&
    typeof rec.name === 'string' &&
    typeof rec.profile === 'string'
  );
}

function isStoredRecordExpired(rec: StoredPianoRecord, nowMs = Date.now()): boolean {
  if (rec.retentionPolicy === 'session') return true;
  if (typeof rec.expiresAt === 'number' && Number.isFinite(rec.expiresAt)) {
    return rec.expiresAt <= nowMs;
  }
  return false;
}

async function readPermanentBundle(): Promise<PermanentBundlePayload> {
  const candidates = [PUBLIC_BUNDLE_PATH, DIST_BUNDLE_PATH];
  let newest: PermanentBundlePayload = { ...EMPTY_BUNDLE };
  const nowMs = Date.now();

  for (const filePath of candidates) {
    try {
      if (!existsSync(filePath)) continue;
      const raw = await fs.readFile(filePath, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<PermanentBundlePayload>;
      const patches = Array.isArray(parsed.patches)
        ? parsed.patches
            .filter((item): item is StoredPianoRecord => isValidPatchRecord(item) && !isStoredRecordExpired(item, nowMs))
            .map((p) => ({ ...p, isPermanent: true }))
        : [];
      const defaultChannels =
        Array.isArray(parsed.defaultChannels) && parsed.defaultChannels.length === 5
          ? parsed.defaultChannels
          : null;
      const updatedAt = typeof parsed.updatedAt === 'number' ? parsed.updatedAt : 0;

      if (updatedAt >= newest.updatedAt) {
        newest = { patches, defaultChannels, updatedAt };
      }
    } catch {
      // Ignore missing or unreadable candidate
    }
  }

  return newest;
}

async function writePermanentBundle(bundle: PermanentBundlePayload): Promise<void> {
  const serialized = `${JSON.stringify(bundle, null, 2)}\n`;
  await fs.mkdir(PUBLIC_DIR, { recursive: true });
  const tempPublic = `${PUBLIC_BUNDLE_PATH}.tmp`;
  await fs.writeFile(tempPublic, serialized, 'utf-8');
  await fs.rename(tempPublic, PUBLIC_BUNDLE_PATH);

  if (existsSync(DIST_DIR)) {
    try {
      const tempDist = `${DIST_BUNDLE_PATH}.tmp`;
      await fs.writeFile(tempDist, serialized, 'utf-8');
      await fs.rename(tempDist, DIST_BUNDLE_PATH);
    } catch {
      // Non-fatal if dist is read-only
    }
  }
}

async function cleanupOrphanedMediaFiles(
  activePatches: StoredPianoRecord[],
  forceImmediate = false
): Promise<void> {
  const referencedNames = new Set<string>();
  for (const p of activePatches) {
    if (typeof p.rawAssetUrl === 'string' && p.rawAssetUrl.startsWith('/permanent-media/')) {
      const base = path.basename(p.rawAssetUrl);
      if (base) referencedNames.add(base);
    }
  }

  const nowMs = Date.now();
  for (const dir of [PUBLIC_MEDIA_DIR, DIST_MEDIA_DIR]) {
    if (!existsSync(dir)) continue;
    try {
      const entries = await fs.readdir(dir);
      for (const entry of entries) {
        if (entry.endsWith('.tmp')) continue;
        if (!referencedNames.has(entry)) {
          const fullPath = path.join(dir, entry);
          if (!forceImmediate && activePatches.length > 0) {
            const st = await fs.stat(fullPath).catch(() => null);
            if (st && nowMs - st.mtimeMs < 60_000) {
              continue;
            }
          }
          await fs.unlink(fullPath).catch(() => {});
        }
      }
    } catch {
      // Non-fatal cleanup
    }
  }
}

function mergePatchLists(
  existing: StoredPianoRecord[],
  incoming: StoredPianoRecord[]
): StoredPianoRecord[] {
  const existingById = new Map<string, StoredPianoRecord>();
  for (const patch of existing) {
    existingById.set(patch.id, { ...patch, isPermanent: true });
  }

  const orderedResult: StoredPianoRecord[] = [];
  const consumedExistingIds = new Set<string>();

  incoming.forEach((rawPatch, idx) => {
    const normalized: StoredPianoRecord = {
      ...rawPatch,
      sortOrder: typeof rawPatch.sortOrder === 'number' ? rawPatch.sortOrder : idx,
      isPermanent: true,
    };
    const directPrev = existingById.get(normalized.id);
    if (directPrev) {
      consumedExistingIds.add(directPrev.id);
      orderedResult.push({
        ...directPrev,
        ...normalized,
        rawAssetUrl: normalized.rawAssetUrl ?? directPrev.rawAssetUrl,
        rawByteLength: normalized.rawByteLength ?? directPrev.rawByteLength,
        rawPresetIndex: normalized.rawPresetIndex ?? directPrev.rawPresetIndex,
        bitDepth: normalized.bitDepth ?? directPrev.bitDepth,
        serializedZones: normalized.serializedZones ?? directPrev.serializedZones,
        isPermanent: true,
      });
      return;
    }

    const duplicateEntry = Array.from(existingById.entries()).find(([eid, p]) => {
      if (consumedExistingIds.has(eid) || !p.fileName || !normalized.fileName) return false;
      return (
        p.fileName.toLowerCase() === normalized.fileName.toLowerCase() &&
        p.name.toLowerCase() === normalized.name.toLowerCase() &&
        p.format === normalized.format
      );
    });

    if (duplicateEntry) {
      const [dupId, dupPrev] = duplicateEntry;
      consumedExistingIds.add(dupId);
      orderedResult.push({
        ...dupPrev,
        ...normalized,
        id: dupId,
        rawAssetUrl: normalized.rawAssetUrl ?? dupPrev.rawAssetUrl,
        rawByteLength: normalized.rawByteLength ?? dupPrev.rawByteLength,
        rawPresetIndex: normalized.rawPresetIndex ?? dupPrev.rawPresetIndex,
        bitDepth: normalized.bitDepth ?? dupPrev.bitDepth,
        serializedZones: normalized.serializedZones ?? dupPrev.serializedZones,
        isPermanent: true,
      });
    } else {
      orderedResult.push(normalized);
    }
  });

  for (const [eid, leftover] of existingById.entries()) {
    if (!consumedExistingIds.has(eid)) {
      orderedResult.push({
        ...leftover,
        sortOrder: orderedResult.length,
        isPermanent: true,
      });
    }
  }

  return orderedResult;
}

function channelsHaveAssignedPatch(channels: unknown[] | null | undefined): boolean {
  if (!Array.isArray(channels) || channels.length !== 5) return false;
  return channels.some((ch) => {
    if (!ch || typeof ch !== 'object') return false;
    const patchId = (ch as Record<string, unknown>).patchId;
    return typeof patchId === 'string' && patchId.trim().length > 0;
  });
}

async function startServer(): Promise<void> {
  const app = express();
  const port = Number(process.env.PORT) || 3000;
  const isProd = process.env.NODE_ENV === 'production';

  app.use((_req: Request, res: Response, next) => {
    res.setHeader('Permissions-Policy', 'midi=*, usb=*, hid=*, speaker-selection=*, microphone=*');
    next();
  });

  // Byte-for-byte streaming binary endpoint BEFORE json middleware so raw audio files are NEVER altered
  app.put('/api/permanent-pianos/raw/:assetName', async (req: Request, res: Response) => {
    try {
      const rawParam = Array.isArray(req.params.assetName)
        ? req.params.assetName[0]
        : req.params.assetName;
      const safeName = sanitizeAssetFileName(rawParam || 'piano.bin');

      await fs.mkdir(PUBLIC_MEDIA_DIR, { recursive: true });
      const finalPublicPath = path.join(PUBLIC_MEDIA_DIR, safeName);
      const tempPublicPath = `${finalPublicPath}.${Date.now()}.tmp`;

      await pipeline(req, createWriteStream(tempPublicPath));
      const stat = await fs.stat(tempPublicPath);
      if (stat.size === 0) {
        await fs.unlink(tempPublicPath).catch(() => {});
        res.status(400).json({ error: 'Empty binary upload' });
        return;
      }

      await fs.rename(tempPublicPath, finalPublicPath);

      if (existsSync(DIST_DIR)) {
        try {
          await fs.mkdir(DIST_MEDIA_DIR, { recursive: true });
          const finalDistPath = path.join(DIST_MEDIA_DIR, safeName);
          const tempDistPath = `${finalDistPath}.${Date.now()}.tmp`;
          await fs.copyFile(finalPublicPath, tempDistPath);
          await fs.rename(tempDistPath, finalDistPath);
        } catch {
          // Non-fatal if dist is read-only
        }
      }

      res.setHeader('Cache-Control', 'no-store');
      res.json({
        ok: true,
        rawAssetUrl: `/permanent-media/${safeName}`,
        byteLength: stat.size,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to store raw audio file';
      res.status(500).json({ error: msg });
    }
  });

  app.use(express.json({ limit: '100mb' }));

  app.get('/api/permanent-pianos', async (_req: Request, res: Response) => {
    try {
      const bundle = await readPermanentBundle();
      res.setHeader('Cache-Control', 'no-store');
      res.json(bundle);
    } catch {
      res.json(EMPTY_BUNDLE);
    }
  });

  app.post('/api/permanent-pianos', async (req: Request, res: Response) => {
    try {
      const body = (req.body || {}) as {
        mode?: 'merge' | 'replace' | 'reorder';
        patches?: unknown[];
        defaultChannels?: unknown[] | null;
      };

      const nowMs = Date.now();
      const mode =
        body.mode === 'replace' ? 'replace' : body.mode === 'reorder' ? 'reorder' : 'merge';
      const incomingPatches = Array.isArray(body.patches)
        ? body.patches
            .filter(
              (item): item is StoredPianoRecord =>
                isValidPatchRecord(item) && !isStoredRecordExpired(item, nowMs)
            )
            .map((p, idx) => ({ ...p, sortOrder: idx, isPermanent: true }))
        : [];
      const incomingChannels =
        Array.isArray(body.defaultChannels) && body.defaultChannels.length === 5
          ? body.defaultChannels
          : null;

      const current = await readPermanentBundle();

      const nextPatches =
        mode === 'replace'
          ? incomingPatches
          : mergePatchLists(current.patches, incomingPatches);

      const validIds = new Set(nextPatches.map((p) => p.id));
      let nextChannels = current.defaultChannels;

      if (mode === 'replace' && incomingChannels) {
        nextChannels = incomingChannels;
      } else if (channelsHaveAssignedPatch(incomingChannels)) {
        nextChannels = incomingChannels;
      } else if (!nextChannels && incomingChannels) {
        nextChannels = incomingChannels;
      }

      if (Array.isArray(nextChannels) && nextChannels.length === 5) {
        nextChannels = nextChannels.map((rawCh, idx) => {
          const ch = (rawCh && typeof rawCh === 'object' ? rawCh : {}) as Record<string, unknown>;
          const patchId = typeof ch.patchId === 'string' && validIds.has(ch.patchId) ? ch.patchId : '';
          return {
            index: idx,
            patchId,
            volume: patchId && typeof ch.volume === 'number' ? ch.volume : 0,
            muted: Boolean(ch.muted),
            octaveShift:
              ch.octaveShift === -1 || ch.octaveShift === 0 || ch.octaveShift === 1
                ? ch.octaveShift
                : 0,
            ccNumber: typeof ch.ccNumber === 'number' ? ch.ccNumber : 71 + idx,
          };
        });
      }

      const updated: PermanentBundlePayload = {
        patches: nextPatches,
        defaultChannels: nextChannels,
        updatedAt: Date.now(),
      };

      await writePermanentBundle(updated);
      if (mode === 'replace') {
        await cleanupOrphanedMediaFiles(nextPatches, nextPatches.length === 0);
      }

      res.setHeader('Cache-Control', 'no-store');
      res.json(updated);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to save permanent pianos';
      res.status(500).json({ error: msg });
    }
  });

  app.delete('/api/permanent-pianos', async (_req: Request, res: Response) => {
    try {
      const cleared: PermanentBundlePayload = {
        patches: [],
        defaultChannels: null,
        updatedAt: Date.now(),
      };
      await writePermanentBundle(cleared);
      await cleanupOrphanedMediaFiles([], true);
      res.setHeader('Cache-Control', 'no-store');
      res.json(cleared);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to clear permanent pianos';
      res.status(500).json({ error: msg });
    }
  });

  app.use('/permanent-media', express.static(PUBLIC_MEDIA_DIR));
  if (existsSync(DIST_MEDIA_DIR)) {
    app.use('/permanent-media', express.static(DIST_MEDIA_DIR));
  }
  app.use('/permanent-media', (_req: Request, res: Response) => {
    res.status(404).end();
  });

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR !== 'true',
        watch:
          process.env.DISABLE_HMR === 'true'
            ? null
            : {
                ignored: [
                  '**/permanent-pianos.json',
                  '**/permanent-pianos.json.tmp',
                  '**/permanent-media/**',
                ],
              },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(DIST_DIR));
    app.use((req, res, next) => {
      if (
        req.method !== 'GET' ||
        req.path.startsWith('/api/') ||
        req.path.startsWith('/permanent-media/')
      ) {
        next();
        return;
      }
      res.sendFile(path.join(DIST_DIR, 'index.html'));
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`GugAi Keys server listening on http://0.0.0.0:${port}`);
  });
}

void startServer();
