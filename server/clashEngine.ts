import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import type { BoundingBox3D, MepCategory, ParsedIfcElement } from './ifcService.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const C_ENGINE_BINARY = path.resolve(__dirname, '../backend/c/clash_engine');
const C_ENGINE_SOURCE = path.resolve(__dirname, '../backend/c/clash_engine.c');
const C_ENGINE_SCHEMA = path.resolve(__dirname, '../backend/c/schema.json');

export type ClashSeverity = 'Critical' | 'High' | 'Medium' | 'Low';

export interface DetectedClashCandidate {
  id: string;
  clashRunId: string;
  projectId: string;
  modelId: string;
  ownerId: string;
  elementAId: string;
  elementAGlobalId: string;
  elementAName: string;
  elementACategory: MepCategory;
  elementBId: string;
  elementBGlobalId: string;
  elementBName: string;
  elementBCategory: MepCategory;
  pairType: string;
  location: string;
  clashCenter: { x: number; y: number; z: number };
  intersectionBox: BoundingBox3D;
  overlapVolume: number;
  maxPenetration: number;
  severity: ClashSeverity;
  status: 'Open' | 'In Progress' | 'Resolved' | 'Ignored';
  detectionMethod: 'AABB_BOUNDING_BOX_APPROXIMATION';
  detectionDate: string;
}

export interface ClashDetectionResult {
  clashes: DetectedClashCandidate[];
  eligibleElementsCount: number;
  pairsEvaluated: number;
  engine: 'aeriod-c' | 'typescript-fallback';
}

export function getClashEngineStatus() {
  const binaryAvailable = fs.existsSync(C_ENGINE_BINARY);
  const sourceAvailable = fs.existsSync(C_ENGINE_SOURCE);
  const schemaAvailable = fs.existsSync(C_ENGINE_SCHEMA);
  return {
    activeEngine: binaryAvailable ? 'Native C11 (GCC) + JSON' : 'TypeScript Fallback + JSON',
    engineId: binaryAvailable ? 'aeriod-c' : 'typescript-fallback',
    binaryReady: binaryAvailable,
    sourceAvailable,
    schemaAvailable,
    dataFormat: 'JSON',
  };
}

const MEP_CATEGORIES: Set<MepCategory> = new Set(['Mechanical', 'Electrical', 'Plumbing']);

function isEligiblePair(catA: MepCategory, catB: MepCategory): boolean {
  return MEP_CATEGORIES.has(catA) && MEP_CATEGORIES.has(catB);
}

function assignPreliminarySeverity(
  maxPenetration: number,
  overlapVolume: number,
  catA: MepCategory,
  catB: MepCategory
): ClashSeverity {
  const crossDiscipline = catA !== catB;
  if (maxPenetration >= 0.15 || (crossDiscipline && overlapVolume >= 0.015)) {
    return 'Critical';
  }
  if (maxPenetration >= 0.06 || crossDiscipline) {
    return 'High';
  }
  if (maxPenetration >= 0.02) {
    return 'Medium';
  }
  return 'Low';
}

export function detectBoundingBoxClashes(params: {
  elements: ParsedIfcElement[];
  projectId: string;
  modelId: string;
  ownerId: string;
  clashRunId: string;
  toleranceMeters?: number;
}): ClashDetectionResult {
  const { elements, projectId, modelId, ownerId, clashRunId, toleranceMeters = 0.001 } = params;

  const eligible = elements
    .filter((el) => el.hasGeometry && el.bbox !== null && MEP_CATEGORIES.has(el.category))
    .sort((a, b) => a.bbox!.minX - b.bbox!.minX);

  const clashes: DetectedClashCandidate[] = [];
  let pairsEvaluated = 0;
  const now = new Date().toISOString();

  for (let i = 0; i < eligible.length; i++) {
    const a = eligible[i];
    const boxA = a.bbox!;

    for (let j = i + 1; j < eligible.length; j++) {
      const b = eligible[j];
      const boxB = b.bbox!;

      if (boxB.minX >= boxA.maxX - toleranceMeters) {
        break;
      }

      if (!isEligiblePair(a.category, b.category)) continue;
      if (a.globalId === b.globalId) continue;

      pairsEvaluated++;

      const minX = Math.max(boxA.minX, boxB.minX);
      const maxX = Math.min(boxA.maxX, boxB.maxX);
      const minY = Math.max(boxA.minY, boxB.minY);
      const maxY = Math.min(boxA.maxY, boxB.maxY);
      const minZ = Math.max(boxA.minZ, boxB.minZ);
      const maxZ = Math.min(boxA.maxZ, boxB.maxZ);

      const ox = maxX - minX;
      const oy = maxY - minY;
      const oz = maxZ - minZ;

      if (ox > toleranceMeters && oy > toleranceMeters && oz > toleranceMeters) {
        const overlapVolume = Number((ox * oy * oz).toFixed(6));
        const maxPenetration = Number(Math.min(ox, oy, oz).toFixed(4));
        const cx = Number(((minX + maxX) / 2).toFixed(3));
        const cy = Number(((minY + maxY) / 2).toFixed(3));
        const cz = Number(((minZ + maxZ) / 2).toFixed(3));

        const storeyLabel =
          a.storey && a.storey !== 'Unassigned'
            ? a.storey
            : b.storey && b.storey !== 'Unassigned'
              ? b.storey
              : 'Model Space';

        const orderedCats = [a.category, b.category].sort();
        const pairType = `${orderedCats[0]} vs ${orderedCats[1]}`;

        clashes.push({
          id: `CL-${String(clashes.length + 1).padStart(4, '0')}-${Date.now().toString(36).slice(-4).toUpperCase()}`,
          clashRunId,
          projectId,
          modelId,
          ownerId,
          elementAId: a.id,
          elementAGlobalId: a.globalId,
          elementAName: a.name,
          elementACategory: a.category,
          elementBId: b.id,
          elementBGlobalId: b.globalId,
          elementBName: b.name,
          elementBCategory: b.category,
          pairType,
          location: `${storeyLabel} (${cx}m, ${cy}m, ${cz}m)`,
          clashCenter: { x: cx, y: cy, z: cz },
          intersectionBox: {
            minX: Number(minX.toFixed(4)),
            minY: Number(minY.toFixed(4)),
            minZ: Number(minZ.toFixed(4)),
            maxX: Number(maxX.toFixed(4)),
            maxY: Number(maxY.toFixed(4)),
            maxZ: Number(maxZ.toFixed(4)),
          },
          overlapVolume,
          maxPenetration,
          severity: assignPreliminarySeverity(maxPenetration, overlapVolume, a.category, b.category),
          status: 'Open',
          detectionMethod: 'AABB_BOUNDING_BOX_APPROXIMATION',
          detectionDate: now,
        });
      }
    }
  }

  return {
    clashes,
    eligibleElementsCount: eligible.length,
    pairsEvaluated,
    engine: 'typescript-fallback',
  };
}

/**
 * Invokes the compiled C11 clash engine safely via stdin/stdout JSON (no shell).
 * Falls back transparently to the TypeScript sweep-and-prune implementation if
 * the native binary is missing or fails to execute.
 */
export async function detectBoundingBoxClashesAsync(params: {
  elements: ParsedIfcElement[];
  projectId: string;
  modelId: string;
  ownerId: string;
  clashRunId: string;
  toleranceMeters?: number;
}): Promise<ClashDetectionResult> {
  if (!fs.existsSync(C_ENGINE_BINARY)) {
    return detectBoundingBoxClashes(params);
  }

  const payload = JSON.stringify({
    projectId: params.projectId,
    modelId: params.modelId,
    ownerId: params.ownerId,
    clashRunId: params.clashRunId,
    toleranceMeters: params.toleranceMeters ?? 0.001,
    elements: params.elements.map((e) => ({
      id: e.id,
      globalId: e.globalId,
      name: e.name,
      category: e.category,
      storey: e.storey || 'Unassigned',
      hasGeometry: Boolean(e.hasGeometry),
      bbox: e.bbox,
    })),
  });

  try {
    const rawStdout = await new Promise<string>((resolve, reject) => {
      const child = spawn(C_ENGINE_BINARY, [], { shell: false, stdio: ['pipe', 'pipe', 'pipe'] });
      const maxBytes = 16 * 1024 * 1024;
      let stdout = '';
      let stderr = '';
      let settled = false;

      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          child.kill('SIGKILL');
          reject(new Error('Native C clash engine timed out.'));
        }
      }, 15000);

      child.stdout.on('data', (chunk: Buffer) => {
        if (stdout.length + chunk.length > maxBytes) {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            child.kill('SIGKILL');
            reject(new Error('Native C clash engine output exceeded limit.'));
          }
          return;
        }
        stdout += chunk.toString('utf-8');
      });

      child.stderr.on('data', (chunk: Buffer) => {
        if (stderr.length < 2048) {
          stderr += chunk.toString('utf-8');
        }
      });

      child.on('error', (err) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(err);
        }
      });

      child.on('close', (code) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (code === 0) {
          resolve(stdout);
        } else {
          reject(new Error(stderr || `C engine exited with code ${code}`));
        }
      });

      child.stdin.on('error', () => {
        // Ignore broken pipe if child exits early
      });
      child.stdin.end(payload, 'utf-8');
    });

    const parsed = JSON.parse(rawStdout) as {
      engine?: string;
      eligibleElementsCount?: number;
      pairsEvaluated?: number;
      clashes?: DetectedClashCandidate[];
    };

    if (Array.isArray(parsed.clashes) && typeof parsed.eligibleElementsCount === 'number') {
      return {
        clashes: parsed.clashes,
        eligibleElementsCount: parsed.eligibleElementsCount,
        pairsEvaluated: Number(parsed.pairsEvaluated || 0),
        engine: 'aeriod-c',
      };
    }
  } catch {
    // Graceful fallback keeps clash detection reliable across platforms
  }

  return detectBoundingBoxClashes(params);
}
